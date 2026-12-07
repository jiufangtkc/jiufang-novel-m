/**
 * WO-159 手動驗收腳本（不進 CI）：用真實 Service Worker 證明「新版待命，不自己接手」。
 *
 * 做法：用目前程式建 v1，再用不同的版本字串建 v2（入口檔雜湊、預先快取清單都不同）。
 * 本機靜態伺服器先只服務 v1，頁面開起來、Service Worker 接管；再把伺服器切成「只有 v2 的檔案」，
 * 讓頁面做更新檢查，新版就會在背景裝好並待命。
 *
 * 檢查：
 *  (a) 新版出現在 registration.waiting
 *  (b) 等待期間頁面沒有重新載入
 *  (c) 舊頁面此時延後載入一個只有 v1 才有的檔案，仍然載得到（來自 v1 的預先快取；伺服器上已經沒有它）
 *  (d) 真實點「現在更新」後頁面重新載入，入口檔變成 v2，提示不再出現
 *  (e) 另開一次：新版待命時關掉頁面再打開（冷啟動），直接是 v2，沒有再出現提示
 *
 * 執行：PLAYWRIGHT_MODULE=<playwright 套件路徑> node qa/wo159-real-sw.mjs
 * 這支不改產品檔，建置用的暫存資料夾放在系統暫存目錄，結束就刪。
 * 驗證力：把 vite.config.ts 暫時改回舊設定（自動更新＋立刻接手）再跑，(b) 或 (c) 應該失敗。
 */
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, resolveChromiumExecutable } from './playwright-env.mjs';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BOOK_ID = 'wo159-sw-book';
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
  const baseVersion = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
  await build({
    root: repoRoot,
    configFile: path.join(repoRoot, 'vite.config.ts'),
    logLevel: 'silent',
    define: { __APP_VERSION__: JSON.stringify(versionLabel ?? baseVersion) },
    build: { outDir, emptyOutDir: true, minify: false, chunkSizeWarningLimit: 100000 },
  });
}

function entryScriptOf(dir) {
  const html = readFileSync(path.join(dir, 'index.html'), 'utf8');
  const match = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/);
  return match ? match[1] : null;
}

function listAssets(dir) {
  return new Set(readdirSync(path.join(dir, 'assets')).filter((name) => name.endsWith('.js')));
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
        res.statusCode = 404; // 有副檔名卻不在目前這份建置裡：真的不存在，不要回 index.html 混過去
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

function seedScript() {
  return {
    projectsJson: JSON.stringify([
      {
        id: BOOK_ID,
        title: '【範例】新版待命驗證',
        updatedLabel: '剛剛',
        bookGoal: 50000,
        shape: 'novel',
        nodes: [
          { id: 'ch-1', type: 'file', title: '第一章　霧港', progress: 'Draft', content: '【範例】待命驗證用的一段文字。', expanded: true },
        ],
        cards: [],
      },
    ]),
    onboardingJson: JSON.stringify({ status: 'done', at: '2026-11-25T00:00:00+08:00' }),
  };
}

async function seed(context) {
  await context.addInitScript(({ projectsJson, onboardingJson }) => {
    try {
      const store = window.localStorage;
      if (!store.getItem('jiufang-novel-m.outline.v1')) {
        store.setItem('jiufang-novel-m.outline.v1', projectsJson);
        store.setItem('jiufang-novel-m.onboarding.v1', onboardingJson);
        store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
      }
    } catch {
      // ignore
    }
  }, seedScript());
}

/** 在頁面裡放一段模組程式（用 Playwright 的 addScriptTag，不是強制觸發），結果記在 window 上，再用 waitForFunction 讀。 */
async function runInPage(page, content) {
  await page.addScriptTag({ type: 'module', content });
}

async function waitingExists(page) {
  await page.waitForFunction(() =>
    navigator.serviceWorker.getRegistration().then((registration) => Boolean(registration && registration.waiting)),
  { timeout: 30000 });
}

async function main() {
  const pw = loadPlaywright();
  const executablePath = resolveChromiumExecutable(pw);
  if (!executablePath) throw new Error('找不到本機 Chromium 執行檔');

  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'wo159-sw-'));
  const dirV1 = path.join(tmpRoot, 'v1');
  const dirV2 = path.join(tmpRoot, 'v2');
  const profileDirs = [path.join(tmpRoot, 'profile-a'), path.join(tmpRoot, 'profile-b')];
  const state = { dir: dirV1 };
  let server = null;
  const openContexts = [];
  try {
    console.log('建置 v1、v2…');
    await buildVersion(dirV1, null);
    await buildVersion(dirV2, '9.9.9-wo159-v2');
    const entryV1 = entryScriptOf(dirV1);
    const entryV2 = entryScriptOf(dirV2);
    check('v1 與 v2 的入口檔不同（建置有分開）', Boolean(entryV1) && Boolean(entryV2) && entryV1 !== entryV2, `${entryV1} / ${entryV2}`);
    const onlyV1 = [...listAssets(dirV1)].filter((name) => !listAssets(dirV2).has(name) && `/assets/${name}` !== entryV1);
    check('找得到只有 v1 才有的延後載入檔', onlyV1.length > 0, onlyV1[0] ?? '');
    if (onlyV1.length === 0 || !entryV1 || !entryV2) throw new Error('建置結果不符合測試前提');
    const lazyChunk = `/assets/${onlyV1[0]}`;

    server = await startServer(state);
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const launch = async (userDataDir) => {
      const context = await pw.chromium.launchPersistentContext(userDataDir, {
        executablePath,
        args: ['--no-sandbox'],
        viewport: { width: 1280, height: 800 },
        locale: 'zh-TW',
      });
      openContexts.push(context);
      return context;
    };

    // ---------- 情境一：(a)(b)(c)(d) ----------
    {
      state.dir = dirV1;
      const context = await launch(profileDirs[0]);
      await seed(context);
      const page = await context.newPage();
      let loads = 0;
      page.on('load', () => {
        loads += 1;
      });
      await page.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-testid="writing-input"]').waitFor({ state: 'visible' });
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 30000 });
      check('v1：Service Worker 已接管頁面', true);

      await page.locator('[data-testid="writing-input"]').click();
      await page.keyboard.type('【範例】等新版時寫的一句。');
      const loadsBefore = loads;

      state.dir = dirV2; // 伺服器上只剩 v2 的檔案
      await runInPage(page, "navigator.serviceWorker.getRegistration().then((r) => r && r.update());");
      await waitingExists(page);
      check('(a) 新版出現在 registration.waiting', true);

      const notice = page.locator('[data-testid="update-notice"]');
      await notice.waitFor({ state: 'visible', timeout: 30000 });
      check('新版待命且稿子暫存成功後，出現更新提示', true);

      await page.waitForTimeout(4000);
      check('(b) 等待期間頁面沒有重新載入', loads === loadsBefore, `載入次數 ${loadsBefore} → ${loads}`);
      const stillControlledByV1 = await page.locator('[data-testid="writing-input"]').inputValue();
      check('(b) 等待期間輸入框的字還在', stillControlledByV1.includes('等新版時寫的一句'));

      await runInPage(
        page,
        `import(${JSON.stringify(lazyChunk)}).then(() => { window.__wo159Chunk = 'ok'; }).catch(() => { window.__wo159Chunk = 'fail'; });`,
      );
      await page.waitForFunction(() => window.__wo159Chunk !== undefined, { timeout: 30000 });
      const chunkResult = await page.waitForFunction(() => window.__wo159Chunk);
      check('(c) 舊頁面延後載入 v1 專有檔仍成功（伺服器上已沒有它）', (await chunkResult.jsonValue()) === 'ok', lazyChunk);

      const reloaded = page.waitForEvent('load', { timeout: 30000 });
      await page.locator('[data-testid="update-notice-apply"]').click();
      await reloaded;
      await page.locator('[data-testid="writing-input"]').waitFor({ state: 'visible' });
      const entryAfter = await page.locator('script[type="module"][src]').first().getAttribute('src');
      check('(d) 按「現在更新」後頁面重新載入，入口檔變成 v2', entryAfter === entryV2, `${entryAfter}`);
      await page.waitForTimeout(1500);
      check('(d) 換版後沒有再出現提示', (await page.locator('[data-testid="update-notice"]').count()) === 0);
      await context.close();
    }

    // ---------- 情境二：(e) 冷啟動直接是 v2 ----------
    {
      state.dir = dirV1;
      const context = await launch(profileDirs[1]);
      await seed(context);
      const keeper = await context.newPage(); // 留一個頁面讓待命版不會被瀏覽器自己上線
      await keeper.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
      await keeper.locator('[data-testid="writing-input"]').waitFor({ state: 'visible' });
      await keeper.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 30000 });
      state.dir = dirV2;
      await runInPage(keeper, "navigator.serviceWorker.getRegistration().then((r) => r && r.update());");
      await waitingExists(keeper);
      await keeper.waitForTimeout(1500);

      await keeper.close(); // 所有頁面都關掉，再重新打開（對應「完全關掉再打開 App」）
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const cold = await context.newPage(); // 新分頁 ＝ 新的工作階段，冷啟動
      await cold.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
      await cold.locator('[data-testid="writing-input"]').waitFor({ state: 'visible', timeout: 30000 });
      await cold.waitForFunction(
        (expected) => {
          const script = document.querySelector('script[type="module"][src]');
          return Boolean(script) && script.getAttribute('src') === expected;
        },
        entryV2,
        { timeout: 30000 },
      );
      check('(e) 全部關掉再打開，直接是 v2', true);
      await cold.waitForTimeout(2000);
      check('(e) 冷啟動換版後沒有再出現提示', (await cold.locator('[data-testid="update-notice"]').count()) === 0);
      await context.close();
    }
  } finally {
    for (const context of openContexts) await context.close().catch(() => undefined);
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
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
