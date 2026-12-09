/**
 * WO-164 手動驗收腳本（不進 CI）：用真實 Service Worker 與兩個分頁，驗證「現在更新」在新版已被別的分頁換上時也會換版。
 *
 * 做法同 qa/wo159-real-sw.mjs：建 v1、再用不同版本字串建 v2，本機伺服器先只服務 v1，之後切成只服務 v2。
 * 全程用 Playwright 的真實點擊與等待；找不到元素、等不到結果就是失敗，不會當成通過。
 *
 *  (f) 兩個分頁都出現提示；分頁一按「現在更新」→ 分頁一換成 v2；分頁二再按「現在更新」→ 9 秒內分頁二重新載入成 v2、提示消失
 *  (g) 分頁一有提示時另開分頁二（載入時冷啟動換版把新版換上，待命的新版沒了，分頁一的提示還在）；
 *      回分頁一按「現在更新」→ 9 秒內分頁一重新載入成 v2、提示消失。
 *      前置條件只檢查「待命的新版已沒有」，不要求分頁二自己變成 v2（實測分頁二不一定會馬上重載，那是 coldStartSwap 既有行為）
 *
 * 執行：PLAYWRIGHT_MODULE=<playwright 套件路徑> CHROMIUM_PATH=<chrome 路徑> node qa/wo164-two-tabs.mjs
 * 驗證力：修正前的 src/pwa/swapAndReload.ts 跑 (f)(g) 應該失敗；修正後通過。
 * 這支不改產品檔，建置與暫存資料夾放在系統暫存目錄，結束就刪。
 */
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, resolveChromiumExecutable } from './playwright-env.mjs';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BOOK_ID = 'wo164-sw-book';
const PAGE_PATH = `/p/${BOOK_ID}/write/ch-1`;
const WAIT_MS = 9000;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? '通過' : '失敗'}：${name}${detail ? `（${detail}）` : ''}`);
}

async function buildVersion(outDir, versionLabel) {
  const { build } = await import('vite');
  await build({
    root: repoRoot,
    configFile: path.join(repoRoot, 'vite.config.ts'),
    logLevel: 'silent',
    define: { __APP_VERSION__: JSON.stringify(versionLabel) },
    build: { outDir, emptyOutDir: true, minify: false, chunkSizeWarningLimit: 100000 },
  });
}

function entryScriptOf(dir) {
  const html = readFileSync(path.join(dir, 'index.html'), 'utf8');
  const match = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/);
  if (!match) throw new Error('找不到入口檔：' + dir);
  return match[1];
}

function startServer(state) {
  const server = createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
    let file = null;
    if (rel) {
      const candidate = path.resolve(state.dir, rel);
      if (candidate.startsWith(state.dir + path.sep) && existsSync(candidate) && statSync(candidate).isFile()) {
        file = candidate;
      }
    }
    if (!file) {
      if (path.extname(rel)) {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      file = path.join(state.dir, 'index.html');
    }
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (/sw\.js$/.test(file) || /index\.html$/.test(file)) res.setHeader('Cache-Control', 'no-store');
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function seed(context) {
  const projectsJson = JSON.stringify([
    {
      id: BOOK_ID,
      title: '【範例】兩個分頁更新驗證',
      updatedLabel: '剛剛',
      bookGoal: 50000,
      shape: 'novel',
      nodes: [{ id: 'ch-1', type: 'file', title: '第一章　霧港', progress: 'Draft', content: '【範例】驗證用的一段文字。', expanded: true }],
      cards: [],
    },
  ]);
  const onboardingJson = JSON.stringify({ status: 'done', at: '2026-11-25T00:00:00+08:00' });
  await context.addInitScript(({ projectsJson: p, onboardingJson: o }) => {
    try {
      const store = window.localStorage;
      if (!store.getItem('jiufang-novel-m.outline.v1')) {
        store.setItem('jiufang-novel-m.outline.v1', p);
        store.setItem('jiufang-novel-m.onboarding.v1', o);
        store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
      }
    } catch {
      // ignore
    }
  }, { projectsJson, onboardingJson });
}

/** 開一個分頁並計算它載入了幾次。 */
async function openTab(context, baseUrl) {
  const page = await context.newPage();
  const tab = { page, loads: 0 };
  page.on('load', () => {
    tab.loads += 1;
  });
  await page.goto(baseUrl + PAGE_PATH, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-testid="writing-input"]').waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30000 });
  return tab;
}

const noticeOf = (tab) => tab.page.locator('[data-testid="update-notice"]');
const applyOf = (tab) => tab.page.locator('[data-testid="update-notice-apply"]');

/** 等頁面的入口檔變成指定的（會跨過重新載入持續重試）；等不到就回 false。 */
async function waitEntry(tab, entry, timeout) {
  try {
    await tab.page.waitForFunction(
      (expected) => document.querySelector('script[type="module"][src]')?.getAttribute('src') === expected,
      entry,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function noticeGone(tab, timeout) {
  try {
    await noticeOf(tab).waitFor({ state: 'hidden', timeout });
    return true;
  } catch {
    return false;
  }
}

/** 切到 v2 並讓分頁做更新檢查，等新版待命。 */
async function triggerUpdate(state, v2, tab) {
  state.dir = v2;
  await tab.page.addScriptTag({
    type: 'module',
    content: 'navigator.serviceWorker.getRegistration().then((r) => r && r.update());',
  });
  await tab.page.waitForFunction(
    () => navigator.serviceWorker.getRegistration().then((r) => Boolean(r && r.waiting)),
    undefined,
    { timeout: 30000 },
  );
  await noticeOf(tab).waitFor({ state: 'visible', timeout: 30000 });
}

async function freshContext(pw, executablePath, tmpRoot, name) {
  const context = await pw.chromium.launchPersistentContext(path.join(tmpRoot, name), {
    executablePath,
    args: ['--no-sandbox', '--headless=new'],
    headless: true,
    viewport: { width: 1280, height: 800 },
    locale: 'zh-TW',
  });
  await seed(context);
  return context;
}

async function scenarioF({ pw, executablePath, tmpRoot, state, v1, v2, entryV2, baseUrl }) {
  state.dir = v1;
  const context = await freshContext(pw, executablePath, tmpRoot, 'f');
  try {
    const tab1 = await openTab(context, baseUrl);
    const tab2 = await openTab(context, baseUrl);
    await triggerUpdate(state, v2, tab1);
    await noticeOf(tab2).waitFor({ state: 'visible', timeout: 30000 });
    check('(f) 兩個分頁都出現更新提示', true);

    await tab1.page.bringToFront();
    await applyOf(tab1).click();
    const tab1Updated = await waitEntry(tab1, entryV2, WAIT_MS);
    check('(f) 分頁一按「現在更新」後換成新版', tab1Updated);

    await tab2.page.bringToFront();
    const before = tab2.loads;
    await applyOf(tab2).click();
    const tab2Updated = await waitEntry(tab2, entryV2, WAIT_MS);
    check('(f) 分頁二再按「現在更新」，9 秒內重新載入成新版', tab2Updated && tab2.loads > before, `載入次數 ${before} → ${tab2.loads}`);
    check('(f) 分頁二的更新提示消失', await noticeGone(tab2, 5000));
  } finally {
    await context.close().catch(() => undefined);
  }
}

async function scenarioG({ pw, executablePath, tmpRoot, state, v1, v2, entryV2, baseUrl }) {
  state.dir = v1;
  const context = await freshContext(pw, executablePath, tmpRoot, 'g');
  try {
    const tab1 = await openTab(context, baseUrl);
    await triggerUpdate(state, v2, tab1);
    check('(g) 分頁一出現更新提示', true);

    // 分頁二載入時，冷啟動換版會把待命的新版換上；分頁一手上就沒有等待中的新版了
    // （分頁二自己不一定會馬上重新載入，那是 coldStartSwap 既有行為，這裡不要求）
    const tab2 = await openTab(context, baseUrl);
    let waitingGone = true;
    try {
      await tab2.page.waitForFunction(
        () => navigator.serviceWorker.getRegistration().then((r) => Boolean(r) && !r.waiting),
        undefined,
        { timeout: 30000 },
      );
    } catch {
      waitingGone = false;
    }
    check('(g) 分頁二載入後，新版已被換上（待命的新版沒了）', waitingGone);
    check('(g) 此時分頁一的更新提示還在', await noticeOf(tab1).isVisible());

    await tab1.page.bringToFront();
    const before = tab1.loads;
    await applyOf(tab1).click();
    const tab1Updated = await waitEntry(tab1, entryV2, WAIT_MS);
    check('(g) 分頁一按「現在更新」，9 秒內重新載入成新版', tab1Updated && tab1.loads > before, `載入次數 ${before} → ${tab1.loads}`);
    check('(g) 分頁一的更新提示消失', await noticeGone(tab1, 5000));
  } finally {
    await context.close().catch(() => undefined);
  }
}

async function main() {
  const pw = loadPlaywright();
  const executablePath = resolveChromiumExecutable(pw) || undefined;
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'wo164-'));
  const v1 = path.join(tmpRoot, 'v1');
  const v2 = path.join(tmpRoot, 'v2');
  const state = { dir: v1 };
  const server = await startServer(state);
  try {
    await buildVersion(v1, 'wo164-v1');
    await buildVersion(v2, 'wo164-v2');
    const entryV2 = entryScriptOf(v2);
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const env = { pw, executablePath, tmpRoot, state, v1, v2, entryV2, baseUrl };
    await scenarioF(env);
    await scenarioG(env);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(tmpRoot, { recursive: true, force: true });
  }
  const failed = results.filter((item) => !item.ok);
  console.log(failed.length === 0 ? '全部通過' : `有 ${failed.length} 項失敗`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
