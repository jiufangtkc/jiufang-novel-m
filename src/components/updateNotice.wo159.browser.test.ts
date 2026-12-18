// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-159：新版待命時的更新提示（真實瀏覽器）。
 *
 * 沒有真的 Service Worker：用 stub 的 virtual:pwa-register 取代，stub 每 50 毫秒看一次
 * cookie「wo159_need」，值一變就呼叫 App 傳進來的 onNeedRefresh；換版函式（updateSW）被呼叫時
 * 把次數記在 localStorage「wo159.swap-count」。測試不直接觸發事件，只用 cookie 當開關。
 * 暫存失敗用 cookie「wo159_fail_stash」控制：init script 讓寫入暫存空間（IndexedDB files）丟錯。
 * 讀瀏覽器內狀態只用 page.waitForFunction（唯讀判斷）。全程真實點擊，只用範例書與假資料。
 */

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname);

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

const STUB_SOURCE = `
export function registerSW(options) {
  // WO-164：swapAndReload 會先問有沒有等待中的新版；這個 stub 假裝有，才會照舊呼叫 updateSW。
  if (navigator.serviceWorker) navigator.serviceWorker.getRegistration = async () => ({ waiting: { postMessage() {} } });
  let last = '';
  setInterval(() => {
    const match = document.cookie.match(/(?:^|; )wo159_need=([^;]*)/);
    const value = match ? match[1] : '';
    if (value && value !== last) {
      last = value;
      if (options && options.onNeedRefresh) options.onNeedRefresh();
    }
  }, 50);
  return async () => {
    const count = Number(localStorage.getItem('wo159.swap-count') || '0') + 1;
    localStorage.setItem('wo159.swap-count', String(count));
  };
}`;

function stubPwaRegisterPlugin() {
  const virtualId = 'virtual:pwa-register';
  const resolvedId = '\0virtual:pwa-register';
  return {
    name: 'stub-pwa-register-wo159',
    resolveId(id) {
      return id === virtualId ? resolvedId : null;
    },
    load(id) {
      return id === resolvedId ? STUB_SOURCE : null;
    },
  };
}

const BOOK_ID = 'wo159-update-book';
const SEED_TEXT = '【範例】更新提示驗證用的一段文字。';

function makeSeedProjects() {
  return [
    {
      id: BOOK_ID,
      title: '【範例】更新提示驗證',
      updatedLabel: '剛剛',
      bookGoal: 50000,
      shape: 'novel',
      nodes: [
        {
          id: 'ch-1',
          type: 'file',
          title: '第一章　霧港',
          progress: 'Draft',
          content: SEED_TEXT,
          expanded: true,
        },
      ],
      cards: [],
    },
  ];
}

async function prepareContext(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport, locale: 'zh-TW' });
  await context.addInitScript(
    ({ projectsJson, onboardingJson }) => {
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
      // 暫存失敗開關：cookie wo159_fail_stash=1 時，寫入暫存空間會丟錯（模擬儲存空間滿了）。
      // 暫存空間是「OPFS 為主、IndexedDB 備援」（appSpace.createMirroredSpace）：主空間寫不進才會改寫備援，
      // 備援寫不進但主空間成功，整體仍算成功。所以兩邊都要讓它失敗，這次暫存才會真的失敗。
      const failing = () => /(?:^|; )wo159_fail_stash=1/.test(document.cookie);
      const originalPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (failing() && this.name === 'files') {
          throw new DOMException('裝置儲存空間已滿（模擬）', 'QuotaExceededError');
        }
        return originalPut.apply(this, args);
      };
      if (typeof FileSystemFileHandle !== 'undefined') {
        const originalCreateWritable = FileSystemFileHandle.prototype.createWritable;
        FileSystemFileHandle.prototype.createWritable = function (...args) {
          if (failing()) {
            return Promise.reject(new DOMException('裝置儲存空間已滿（模擬）', 'QuotaExceededError'));
          }
          return originalCreateWritable.apply(this, args);
        };
      }
    },
    {
      projectsJson: JSON.stringify(makeSeedProjects()),
      onboardingJson: JSON.stringify({ status: 'done', at: '2026-11-25T00:00:00+08:00' }),
    },
  );
  return context;
}

function boxesOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/**
 * 提示顯示時重新量測：不蓋住畫面上看得到的導覽、符號列、頁首；在可見畫面內；
 * 輸入框不可被完全蓋住（至少還有 40px 高、40px 寬的一塊看得到）。回傳實際比對過的元素 id。
 * 手機直拿／橫拿輸入框有焦點時是「鍵盤開著」，底部導覽依設計隱藏，所以改比對還看得到的符號列與頁首。
 */
async function expectNoticeClear(page, notice, viewport) {
  const noticeBox = await notice.boundingBox();
  expect(noticeBox).not.toBeNull();
  const checked = [];
  const targets = [
    ['bottom-nav', page.locator('[data-testid="bottom-nav"]')],
    ['nav-rail', page.locator('[data-testid="nav-rail"]')],
    ['symbol-bar', page.locator('[data-testid="symbol-bar"]')],
    ['topbar', page.locator('.editor .topbar').first()],
  ];
  for (const [name, target] of targets) {
    if (!(await target.isVisible())) continue;
    const box = await target.boundingBox();
    expect(box, `${name} 看得到卻量不到位置`).not.toBeNull();
    expect(
      boxesOverlap(noticeBox, box),
      `更新提示不可蓋住 ${name} notice=${JSON.stringify(noticeBox)} target=${JSON.stringify(box)}`,
    ).toBe(false);
    checked.push(name);
  }
  expect(checked.length, '畫面上要至少有一個導覽或操作列可以比對').toBeGreaterThan(0);
  expect(noticeBox.x).toBeGreaterThanOrEqual(0);
  expect(noticeBox.y).toBeGreaterThanOrEqual(0);
  expect(noticeBox.x + noticeBox.width).toBeLessThanOrEqual(viewport.width);
  expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(viewport.height);

  const inputBox = await page.locator('[data-testid="writing-input"]').boundingBox();
  expect(inputBox).not.toBeNull();
  const left = Math.max(inputBox.x, 0);
  const right = Math.min(inputBox.x + inputBox.width, viewport.width);
  const top = Math.max(inputBox.y, 0);
  const bottom = Math.min(inputBox.y + inputBox.height, viewport.height);
  // 把輸入框切成「提示上方」「提示下方」兩塊，看哪一塊還有足夠面積。
  const above = Math.min(bottom, noticeBox.y) - top;
  const below = bottom - Math.max(top, noticeBox.y + noticeBox.height);
  expect(right - left, '輸入框可見寬度').toBeGreaterThanOrEqual(40);
  expect(Math.max(above, below), '輸入框不可被提示完全蓋住').toBeGreaterThanOrEqual(40);
  return checked;
}

let needCounter = 0;
async function notifyNewVersion(context, baseUrl) {
  needCounter += 1;
  await context.addCookies([{ name: 'wo159_need', value: String(needCounter), url: baseUrl }]);
}
async function setFailStash(context, baseUrl, on) {
  await context.addCookies([{ name: 'wo159_fail_stash', value: on ? '1' : '0', url: baseUrl }]);
}
async function swapCount(context) {
  const state = await context.storageState();
  for (const origin of state.origins) {
    const item = origin.localStorage.find((entry) => entry.name === 'wo159.swap-count');
    if (item) return Number(item.value);
  }
  return 0;
}

describe('WO-159 更新提示（真實瀏覽器）', () => {
  let outDir = '';
  let server = null;
  let baseUrl = '';
  let browser = null;

  beforeAll(async () => {
    const pw = loadPlaywright();
    const executablePath = resolveChromiumExecutable(pw);
    expect(executablePath, '找不到本機 Chromium 執行檔').toBeTruthy();

    const appVersion = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
    const { build } = await import('vite');
    const react = (await import('@vitejs/plugin-react')).default;
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo159-browser-'));
    await build({
      configFile: false,
      root: repoRoot,
      base: '/',
      define: { __APP_VERSION__: JSON.stringify(appVersion) },
      plugins: [react(), stubPwaRegisterPlugin()],
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true, copyPublicDir: false, minify: false, chunkSizeWarningLimit: 100000 },
    });

    const publicDir = path.join(repoRoot, 'public');
    const resolveStaticFile = (urlPath) => {
      const rel = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
      if (rel) {
        for (const baseDir of [outDir, publicDir]) {
          const candidate = path.resolve(baseDir, rel);
          if (
            (candidate === baseDir || candidate.startsWith(baseDir + path.sep)) &&
            existsSync(candidate) &&
            statSync(candidate).isFile()
          ) {
            return candidate;
          }
        }
      }
      return path.join(outDir, 'index.html');
    };

    server = createServer((req, res) => {
      const file = resolveStaticFile(req.url || '/');
      res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      if (req.method === 'HEAD') {
        res.statusCode = 200;
        res.end();
        return;
      }
      res.end(readFileSync(file));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    browser = await pw.chromium.launch({ executablePath, args: ['--no-sandbox'] });
  }, 180000);

  afterAll(async () => {
    await browser?.close();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  async function openWriting(context) {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
    const input = page.locator('[data-testid="writing-input"]');
    await input.waitFor({ state: 'visible' });
    return { page, input };
  }

  for (const layout of [
    { name: '手機直拿 390', viewport: { width: 390, height: 844 } },
    { name: '寬版 1280', viewport: { width: 1280, height: 800 } },
  ]) {
    it(`${layout.name}：暫存成功後出現提示；打字不被打斷；不蓋住導覽；× 關掉後不再出現；現在更新換版一次`, async () => {
      const context = await prepareContext(browser, baseUrl, layout.viewport);
      try {
        const { page, input } = await openWriting(context);
        const notice = page.locator('[data-testid="update-notice"]');
        expect(await notice.count()).toBe(0); // 沒有新版時沒有提示

        // 游標在輸入框、先打一些字
        await input.click();
        await page.keyboard.type('先寫一句。');
        const before = (await input.inputValue()).length;

        await notifyNewVersion(context, baseUrl);
        await notice.waitFor({ state: 'visible' });
        expect(await notice.innerText()).toContain('有新版本。稿子已暫存。');
        const applyButton = page.locator('[data-testid="update-notice-apply"]');
        const closeButton = page.locator('[data-testid="update-notice-close"]');
        expect((await applyButton.innerText()).trim()).toBe('現在更新');
        expect((await closeButton.innerText()).trim()).toBe('×');
        expect(await closeButton.getAttribute('aria-label')).toBe('關閉更新提示');

        // 提示出現時輸入框仍有焦點，能繼續打字
        expect(await page.locator('[data-testid="writing-input"]:focus').count()).toBe(1);
        await page.keyboard.type('繼續打字。');
        expect((await input.inputValue()).length).toBeGreaterThan(before);

        // 不遮住畫面上看得到的導覽、符號列、頁首，也沒有超出可見畫面；輸入框仍有一部分看得到。
        const checked = await expectNoticeClear(page, notice, layout.viewport);
        if (layout.viewport.width >= 1024) expect(checked).toContain('nav-rail');

        // 真實點「×」：提示消失、輸入框焦點還在、能繼續打字
        await closeButton.click();
        await notice.waitFor({ state: 'detached' });
        expect(await page.locator('[data-testid="writing-input"]:focus').count()).toBe(1);
        const afterClose = (await input.inputValue()).length;
        await page.keyboard.type('再一句。');
        expect((await input.inputValue()).length).toBeGreaterThan(afterClose);

        // 再通知一次：本次開啟期間不再出現
        await notifyNewVersion(context, baseUrl);
        await page.waitForTimeout(600);
        expect(await notice.count()).toBe(0);
        expect(await swapCount(context)).toBe(0); // 沒按「現在更新」，從頭到尾沒換版
      } finally {
        await context.close();
      }
    }, 90000);
  }

  it('手機橫拿 844x390、輸入框有焦點：提示在可見畫面內，不蓋符號列與頁首，輸入框仍有可見的一塊', async () => {
    const viewport = { width: 844, height: 390 };
    const context = await prepareContext(browser, baseUrl, viewport);
    try {
      const { page, input } = await openWriting(context);
      await input.click();
      await page.keyboard.type('橫拿時先寫一句。');
      await notifyNewVersion(context, baseUrl);
      const notice = page.locator('[data-testid="update-notice"]');
      await notice.waitFor({ state: 'visible' });
      expect(await page.locator('[data-testid="writing-input"]:focus').count()).toBe(1);
      await expectNoticeClear(page, notice, viewport);
      // 兩顆按鈕都在畫面內、點得到：真實點 ×，焦點還在
      await page.locator('[data-testid="update-notice-close"]').click();
      await notice.waitFor({ state: 'detached' });
      expect(await page.locator('[data-testid="writing-input"]:focus').count()).toBe(1);
    } finally {
      await context.close();
    }
  }, 90000);

  it('真實點「現在更新」：換版函式只被呼叫一次', async () => {
    const context = await prepareContext(browser, baseUrl, { width: 1280, height: 800 });
    try {
      const { page, input } = await openWriting(context);
      await input.click();
      await page.keyboard.type('更新前的一句。');
      await notifyNewVersion(context, baseUrl);
      const notice = page.locator('[data-testid="update-notice"]');
      await notice.waitFor({ state: 'visible' });
      await page.locator('[data-testid="update-notice-apply"]').click();
      await page.waitForFunction(() => window.localStorage.getItem('wo159.swap-count') === '1');
      await page.waitForTimeout(500);
      expect(await swapCount(context)).toBe(1);
    } finally {
      await context.close();
    }
  }, 90000);

  it('模擬有效：同樣的失敗開關下，既有的「立刻暫存稿子」鈕會跳暫存失敗提示，解除後跳「已暫存」', async () => {
    const context = await prepareContext(browser, baseUrl, { width: 1280, height: 800 });
    try {
      // 先開寫作頁（Workspace 在掛上後才把這本設為目前開著的稿子），再用真實點擊切到「檔案」頁；
      // 直接用網址開檔案頁時，目前稿子可能還沒設好，暫存會回「沒有稿子可暫存」，不跳任何提示。
      const { page } = await openWriting(context);
      await page.locator('[data-testid="nav-rail"] [data-testid="nav-files"]').click();
      const stashButton = page.locator('[data-testid="stash-draft"]');
      await stashButton.waitFor({ state: 'visible' });

      await setFailStash(context, baseUrl, true);
      await stashButton.click();
      await page.getByText('暫存沒成功，請再按一次「立刻暫存稿子」').waitFor({ state: 'visible', timeout: 15000 });

      await setFailStash(context, baseUrl, false);
      await stashButton.click();
      await page.getByText('已暫存', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    } finally {
      await context.close();
    }
  }, 90000);

  it('暫存失敗時不出現提示；解除失敗後再暫存成功，提示才出現', async () => {
    const context = await prepareContext(browser, baseUrl, { width: 1280, height: 800 });
    try {
      const { page, input } = await openWriting(context);
      await input.click();
      await page.keyboard.type('暫存失敗時的一句。');

      await setFailStash(context, baseUrl, true);
      await notifyNewVersion(context, baseUrl);
      await page.waitForTimeout(1200);
      const notice = page.locator('[data-testid="update-notice"]');
      expect(await notice.count(), '暫存沒成功時不可顯示「稿子已暫存」').toBe(0);
      expect(await swapCount(context)).toBe(0);

      // 解除失敗，再打字讓背景自動暫存成功 → 提示出現
      await setFailStash(context, baseUrl, false);
      await page.keyboard.type('解除後再寫一句。');
      await notice.waitFor({ state: 'visible', timeout: 15000 });
      expect(await notice.innerText()).toContain('有新版本。稿子已暫存。');
    } finally {
      await context.close();
    }
  }, 90000);

  it('按「現在更新」時暫存失敗：不換版、提示還在，解除失敗後再按才換版', async () => {
    const context = await prepareContext(browser, baseUrl, { width: 1280, height: 800 });
    try {
      const { page, input } = await openWriting(context);
      await input.click();
      await page.keyboard.type('按更新時暫存失敗的一句。');
      await notifyNewVersion(context, baseUrl);
      const notice = page.locator('[data-testid="update-notice"]');
      await notice.waitFor({ state: 'visible' });

      await setFailStash(context, baseUrl, true);
      await page.locator('[data-testid="update-notice-apply"]').click();
      await page.getByText('暫存沒成功，請再按一次「立刻暫存稿子」').waitFor({ state: 'visible' });
      expect(await swapCount(context)).toBe(0);
      expect(await notice.count()).toBe(1);

      await setFailStash(context, baseUrl, false);
      await page.locator('[data-testid="update-notice-apply"]').click();
      await page.waitForFunction(() => window.localStorage.getItem('wo159.swap-count') === '1');
    } finally {
      await context.close();
    }
  }, 90000);

  it('WO-171：按「現在更新」後按鈕立刻變灰、顯示「更新中…」、不能重複觸發', async () => {
    const context = await prepareContext(browser, baseUrl, { width: 1280, height: 800 });
    try {
      const { page, input } = await openWriting(context);
      await input.click();
      await page.keyboard.type('更新中回饋的一句。');
      await notifyNewVersion(context, baseUrl);
      await page.locator('[data-testid="update-notice"]').waitFor({ state: 'visible' });
      const apply = page.locator('[data-testid="update-notice-apply"]');
      await apply.click();
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="update-notice-apply"]');
        return Boolean(el) && el.textContent === '更新中…' && el.disabled && el.getAttribute('aria-busy') === 'true';
      });
      await page.waitForFunction(
        () => Number(getComputedStyle(document.querySelector('[data-testid="update-notice-apply"]')).opacity) < 1,
      );
      expect(await apply.isDisabled()).toBe(true); // disabled 的按鈕點不下去，不會重複觸發
      await page.waitForTimeout(500);
      expect(await swapCount(context)).toBe(1);
    } finally {
      await context.close();
    }
  }, 90000);
});
