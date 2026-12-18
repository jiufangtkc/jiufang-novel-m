// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-170：書內匯入文字檔的實際操作（真實點擊、真實選檔、假時鐘走 10 秒）。只用【範例】假稿。
 * 設了 WO170_SHOTS=資料夾 時，順便存畫面截圖供對照樣品圖。
 * 沒有 Chromium 的環境整組略過（與其他 browser 測試相同）。
 */

function hasBrowserRuntime(): boolean {
  try {
    return Boolean(resolveChromiumExecutable(loadPlaywright()));
  } catch {
    return false;
  }
}
const canRunBrowser = hasBrowserRuntime();

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const shotsDir = process.env.WO170_SHOTS ?? '';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

const BOOK_ID = 'wo170-book';
const chapter = (id, title, children) => ({
  id,
  type: 'file',
  title,
  progress: 'Draft',
  content: `【範例】${title}的正文。`,
  expanded: true,
  ...(children ? { children } : {}),
});
const NOVEL = [
  {
    id: 'v1',
    type: 'folder',
    title: '第一卷　霧港',
    expanded: true,
    children: [
      chapter('c1', '第一章　末班車', [
        { id: 's1', type: 'scene', title: '第一幕　月台', content: '【範例】幕一' },
        { id: 's2', type: 'scene', title: '第二幕　賣花的孩子', content: '【範例】幕二' },
      ]),
      chapter('c2', '第二章　雨夜的狐狸'),
    ],
  },
  { id: 'v2', type: 'folder', title: '第二卷　燈塔', expanded: true, children: [chapter('c3', '第三章　燈塔的信')] },
];
const FLAT = [chapter('c1', '第一章　末班車'), chapter('c2', '第二章　雨夜的狐狸')];
const SINGLE = [{ ...chapter('only', '【範例】月台上的狐狸'), content: '【範例】原本的內容。' }];
const seedOf = (shape, nodes) => [
  { id: BOOK_ID, title: '【範例】月台上的狐狸', updatedLabel: '剛剛', bookGoal: 50000, shape, nodes, cards: [] },
];

const IMPORT_TEXT = '序章　霧裡的燈\n【範例】霧散了以後。\n第一章　來信\n【範例】信在抽屜裡放了三年。\n第二章　回信\n【範例】回信寫了一半。\n';
const txt = (name, text = IMPORT_TEXT) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') });

describe.skipIf(!canRunBrowser)('WO-170 書內匯入（真實瀏覽器）', () => {
  let outDir = '';
  let server = null;
  let baseUrl = '';
  let browser = null;

  beforeAll(async () => {
    const pw = loadPlaywright();
    const executablePath = resolveChromiumExecutable(pw);
    const appVersion = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
    const { build } = await import('vite');
    const react = (await import('@vitejs/plugin-react')).default;
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo170-browser-'));
    await build({
      configFile: false,
      root: repoRoot,
      base: '/',
      define: { __APP_VERSION__: JSON.stringify(appVersion) },
      plugins: [
        react(),
        {
          name: 'stub-pwa-register-for-test',
          resolveId: (id) => (id === 'virtual:pwa-register' ? '\0virtual:pwa-register' : null),
          load: (id) =>
            id === '\0virtual:pwa-register' ? 'export function registerSW() { return () => Promise.resolve(); }' : null,
        },
      ],
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true, copyPublicDir: false, minify: false, chunkSizeWarningLimit: 100000 },
    });
    const publicDir = path.join(repoRoot, 'public');
    server = createServer((req, res) => {
      const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
      let file = path.join(outDir, 'index.html');
      for (const baseDir of [outDir, publicDir]) {
        const candidate = path.resolve(baseDir, rel);
        if (rel && candidate.startsWith(baseDir + path.sep) && existsSync(candidate) && statSync(candidate).isFile()) {
          file = candidate;
          break;
        }
      }
      res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
      res.end(readFileSync(file));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    browser = await pw.chromium.launch({ executablePath, args: ['--no-sandbox'] });
    if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  }, 240000);

  afterAll(async () => {
    await browser?.close();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  async function open(viewport, seed, route = 'write', options = {}) {
    const context = await browser.newContext({
      viewport,
      hasTouch: options.touch ?? true,
      isMobile: options.mobile ?? true,
    });
    await context.addInitScript(
      ({ projects }) => {
        const store = window.localStorage;
        if (store.getItem('jiufang-novel-m.outline.v1')) return;
        store.setItem('jiufang-novel-m.outline.v1', projects);
        store.setItem('jiufang-novel-m.onboarding.v1', JSON.stringify({ status: 'done', at: '2026-12-10T00:00:00+08:00' }));
        store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
      },
      { projects: JSON.stringify(seed) },
    );
    const page = await context.newPage();
    if (options.clock) await page.clock.install();
    await page.goto(`${baseUrl}/p/${BOOK_ID}/${route}`, { waitUntil: 'domcontentloaded' });
    return { context, page };
  }

  const byId = (page, testId) => page.locator(`[data-testid="${testId}"]`);
  const dialog = (page) => byId(page, 'import-text-dialog');

  async function shot(page, name) {
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
  }

  /** 點入口、真的開出系統選檔、選檔。 */
  async function pickFile(page, file) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), byId(page, 'tree-import-text').click()]);
    await chooser.setFiles(file);
  }

  async function height(locator) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    return box.height;
  }

  it('入口在「＋ 新增卷」底下；手機 390 與 375、橫放高 44；iPad 直式 44；電腦寬版和新增卷同為 36', async () => {
    for (const [name, viewport, options, expected] of [
      ['手機390', { width: 390, height: 844 }, {}, 44],
      ['手機375', { width: 375, height: 667 }, {}, 44],
      ['手機橫放', { width: 844, height: 390 }, {}, 44],
      ['iPad直式', { width: 820, height: 1180 }, { touch: false, mobile: false }, 44],
      ['電腦寬版', { width: 1280, height: 800 }, { touch: false, mobile: false }, 36],
    ]) {
      const { context, page } = await open(viewport, seedOf('novel', NOVEL), 'write', options);
      try {
        const entry = page.locator('[data-inline-add="import"] .tree-inline-add');
        await entry.waitFor({ state: 'visible' });
        expect(await entry.textContent(), name).toContain('＋ 匯入文字檔');
        expect(Math.round(await height(entry)), name).toBeGreaterThanOrEqual(expected);
        if (name === '電腦寬版') {
          expect(Math.round(await height(entry)), name).toBe(Math.round(await height(page.locator('[data-inline-add="volume"] .tree-inline-add'))));
        }
        // 位置：在「＋ 新增卷」正下方
        const volumeBox = await page.locator('[data-inline-add="volume"]').boundingBox();
        const importBox = await page.locator('[data-inline-add="import"]').boundingBox();
        expect(importBox.y, name).toBeGreaterThanOrEqual(volumeBox.y + volumeBox.height - 1);
        if (name === '手機390') await shot(page, '01-入口-手機390');
        if (name === 'iPad直式') await shot(page, '02b-入口-iPad直式');
      } finally {
        await context.close();
      }
    }
  }, 180000);

  it('整理目錄時入口和「＋ 新增卷」一樣不顯示', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('novel', NOVEL));
    try {
      await byId(page, 'organize-toggle').click();
      expect(await page.locator('[data-inline-add="import"]').count()).toBe(0);
      expect(await page.locator('[data-inline-add="volume"]').isVisible()).toBe(false);
    } finally {
      await context.close();
    }
  }, 60000);

  it('長篇：選位置（預設全書最後面、不列幕）→ 例子 → 預覽 → 確定 → 去看看 → 復原', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('novel', NOVEL));
    try {
      await pickFile(page, txt('範例-燈塔來信.txt'));
      const dlg = dialog(page);
      await dlg.waitFor({ state: 'visible' });
      expect(await byId(page, 'import-text-step').textContent()).toBe('第 2 步，共 4 步');
      expect(await dlg.locator('h2').textContent()).toBe('插在哪裡？');
      expect(await byId(page, 'import-text-file').textContent()).toBe('文字檔：範例-燈塔來信.txt');
      expect(await dlg.textContent()).toContain('匯入的內容會變成章，放在你選的位置。');
      const places = byId(page, 'book-import-place');
      expect(await places.first().textContent()).toContain('放到全書最後面');
      expect(await places.first().textContent()).toContain('✓ 預設');
      expect(await places.first().getAttribute('aria-checked')).toBe('true');
      expect(await dlg.textContent()).not.toContain('幕');
      for (const handle of await places.all()) expect(await height(handle)).toBeGreaterThanOrEqual(43.5);
      expect(await height(byId(page, 'import-text-next'))).toBeGreaterThanOrEqual(43.5);
      expect(await byId(page, 'import-text-next').textContent()).toBe('下一步：填章名例子');
      await shot(page, '03a-插在哪裡-手機390');

      await dlg.locator('[data-place-id="after:c1"]').click();
      await byId(page, 'import-text-next').click();
      expect(await byId(page, 'import-text-step').textContent()).toBe('第 3 步，共 4 步');
      expect(await byId(page, 'book-import-bar').textContent()).toBe('會插在：『第一章　末班車』後面（第一卷　霧港）');
      expect(await byId(page, 'import-text-back-step').textContent()).toBe('回上一步改位置');
      await byId(page, 'import-text-preview-button').click();
      await byId(page, 'import-text-summary').waitFor({ state: 'visible' });
      expect(await byId(page, 'import-text-step').textContent()).toBe('第 4 步，共 4 步');
      expect(await byId(page, 'import-text-summary').textContent()).toBe('找到 3 章，第一章是『序章　霧裡的燈』');
      expect(await byId(page, 'book-import-bar').textContent()).toBe('會插在：『第一章　末班車』後面（第一卷　霧港）');
      expect(await byId(page, 'import-text-back-step').textContent()).toBe('回上一步改位置');
      await shot(page, '04b-分章預覽-手機390');

      // 回上一步改位置、選全書最後面再回來
      await byId(page, 'import-text-back-step').click();
      await dlg.locator('[data-place-id="end"]').click();
      await byId(page, 'import-text-next').click();
      expect(await byId(page, 'book-import-bar').textContent()).toBe('會插在：全書最後面（第二卷　燈塔）');
      await byId(page, 'import-text-preview-button').click();
      await byId(page, 'import-text-confirm').click();
      await dlg.waitFor({ state: 'detached' });

      // 完成：新章有標記、提示有位置、去看看與復原
      const imported = page.locator('.tree-row.is-imported');
      expect(await imported.count()).toBe(3);
      expect(await imported.first().locator('.sr-only').textContent()).toBe('這次匯入的章');
      expect(await byId(page, 'book-import-done-text').textContent()).toBe('已匯入 3 章，放在全書最後面');
      expect(await height(byId(page, 'book-import-view'))).toBeGreaterThanOrEqual(43.5);
      expect(await height(byId(page, 'book-import-undo-btn'))).toBeGreaterThanOrEqual(43.5);
      await shot(page, '05a-完成與復原-手機390');

      // 去看看：跳到匯入的第一章；手機目錄收起來，提示與復原浮在寫作畫面，只剩復原
      await byId(page, 'book-import-view').click();
      await page.waitForURL(/\/write\/.+imp/);
      expect(await byId(page, 'writing-input').inputValue()).toContain('霧散了以後');
      await byId(page, 'book-import-float').waitFor({ state: 'visible' });
      expect(await byId(page, 'book-import-done-text').textContent()).toBe('已匯入 3 章，放在全書最後面');
      expect(await byId(page, 'book-import-view').count()).toBe(0);
      expect(await byId(page, 'book-import-undo-btn').isVisible()).toBe(true);
      await shot(page, '11-去看看之後');

      // 復原：整批拿掉、回到匯入前；人在被拿掉的章裡，會回到原本還在的章
      await byId(page, 'book-import-undo-btn').click();
      await page.getByText('已復原，剛才匯入的 3 章已拿掉').waitFor({ state: 'visible' });
      expect(await byId(page, 'book-import-done-text').count()).toBe(0);
      expect(await page.locator('.tree-row.is-imported').count()).toBe(0);
      expect(new URL(page.url()).pathname).not.toContain('imp');
      // 匯入的章真的從目錄移除，原本的卷、章、幕都還在
      const rows = await page.locator('[data-testid="chapter-tree"] [data-node-id]').all();
      const ids = await Promise.all(rows.map((row) => row.getAttribute('data-node-id')));
      expect(ids.some((id) => id.includes('imp'))).toBe(false);
      for (const id of ['v1', 'c1', 's1', 's2', 'c2', 'v2', 'c3']) expect(ids).toContain(id);
    } finally {
      await context.close();
    }
  }, 180000);

  it('沒有分卷的書：選位置清單只有「全書」一組，沒有卷名小標', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('novel', FLAT));
    try {
      await pickFile(page, txt('範例.txt'));
      await dialog(page).waitFor({ state: 'visible' });
      expect(await byId(page, 'book-import-group-title').allTextContents()).toEqual(['全書']);
      expect(await byId(page, 'book-import-place').allTextContents()).toEqual([
        '放到全書最後面✓ 預設',
        '放到最前面',
        '放到『第一章　末班車』後面',
        '放到『第二章　雨夜的狐狸』後面',
      ]);
      await shot(page, '09b-沒有分卷的書');
      await dialog(page).locator('[data-place-id="top-start"]').click();
      await byId(page, 'import-text-next').click();
      expect(await byId(page, 'book-import-bar').textContent()).toBe('會插在：最前面');
      await byId(page, 'import-text-preview-button').click();
      await byId(page, 'import-text-confirm').click();
      await dialog(page).waitFor({ state: 'detached' });
      expect(await byId(page, 'book-import-done-text').textContent()).toBe('已匯入 3 章，放在最前面');
      const rows = await page.locator('[data-testid="chapter-tree"] [data-node-id]').all();
      const order = await Promise.all(rows.map((row) => row.getAttribute('data-node-id')));
      expect(order.slice(3)).toEqual(['c1', 'c2']);
      expect(order.slice(0, 3).every((id) => id.includes('imp'))).toBe(true);
    } finally {
      await context.close();
    }
  }, 120000);

  it('空白書：第 2 步只說明、不用選位置；位置條「會放進」；完成提示不寫位置', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('single', []));
    try {
      await pickFile(page, txt('範例.txt'));
      await dialog(page).waitFor({ state: 'visible' });
      expect(await byId(page, 'import-text-step').textContent()).toBe('第 2 步，共 4 步');
      expect(await byId(page, 'book-import-blank').textContent()).toBe('這份稿子還沒有章。匯入的內容會成為這份稿子的章。');
      expect(await byId(page, 'book-import-place').count()).toBe(0);
      await byId(page, 'import-text-next').click();
      expect(await byId(page, 'book-import-bar').textContent()).toBe('會放進：這份稿子（原本還沒有章）');
      expect(await byId(page, 'import-text-back-step').textContent()).toBe('回上一步');
      await byId(page, 'import-text-preview-button').click();
      await byId(page, 'import-text-confirm').click();
      await dialog(page).waitFor({ state: 'detached' });
      expect(await byId(page, 'book-import-done-text').textContent()).toBe('已匯入 3 章');
      await shot(page, '09-空白書完成');
      await byId(page, 'book-import-undo-btn').click();
      await page.getByText('已復原，剛才匯入的 3 章已拿掉').waitFor({ state: 'visible' });
      expect(await page.locator('[data-testid="chapter-tree"] [data-node-id]').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 120000);

  it('單篇合併：預設合併、只有 3 步、預覽有分隔線、完成後仍是單篇、字接在最後、復原不留殘字', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('single', SINGLE));
    try {
      await pickFile(page, txt('範例-雨停之後.txt'));
      await dialog(page).waitFor({ state: 'visible' });
      expect(await byId(page, 'import-text-step').textContent()).toBe('第 2 步，共 3 步');
      expect(await dialog(page).locator('h2').textContent()).toBe('匯入的文字要怎麼放？');
      expect(await dialog(page).textContent()).toContain('這份稿子是單篇，只有一篇文章。');
      expect(await byId(page, 'book-import-how-merge').getAttribute('aria-checked')).toBe('true');
      expect(await byId(page, 'book-import-how-merge').textContent()).toContain('接在這篇最後面，這份稿子仍然是單篇。');
      expect(await byId(page, 'book-import-how-separate').textContent()).toContain('放在這篇後面，成為新的章。這份稿子會變成長篇，出現目錄。');
      expect(await byId(page, 'import-text-next').textContent()).toBe('下一步：看匯入預覽');
      await shot(page, '08-單篇-怎麼放');
      await byId(page, 'import-text-next').click();
      expect(await byId(page, 'import-text-step').textContent()).toBe('第 3 步，共 3 步');
      expect(await byId(page, 'book-import-bar').textContent()).toBe('會放在：這篇最後面（合併進同一篇）');
      expect(await byId(page, 'book-import-merge-divider').textContent()).toBe('—— 從這裡開始是匯入的文字 ——');
      expect(await dialog(page).textContent()).toContain('文字檔裡如果有章名，會照原樣留在文字裡，不會另外分成好幾章。匯入後這份稿子仍然是單篇。');
      expect(await byId(page, 'import-text-back-step').textContent()).toBe('回上一步改放法');
      await shot(page, '08-單篇-合併預覽');
      await byId(page, 'import-text-confirm').click();
      await dialog(page).waitFor({ state: 'detached' });
      expect(await byId(page, 'book-import-done-text').textContent()).toBe('已匯入，接在這篇最後面');
      expect(await byId(page, 'book-import-view').count()).toBe(0);
      expect(await page.locator('[data-testid="chapter-tree"] [data-node-id]').count()).toBe(1);

      // 正文：原文在前、匯入的字在後、檔內章名照原樣、沒有分隔線
      await page.locator('[data-node-id="only"] .tree-main').click();
      const body = await byId(page, 'writing-input').inputValue();
      expect(body.startsWith('【範例】原本的內容。')).toBe(true);
      expect(body.endsWith(IMPORT_TEXT)).toBe(true);
      expect(body).toContain('第一章　來信');
      expect(body).not.toContain('從這裡開始是匯入的文字');
      // 完成提示在寫作畫面仍看得到（目錄已收起）
      await byId(page, 'book-import-float').waitFor({ state: 'visible' });
      await byId(page, 'book-import-undo-btn').click();
      await page.getByText('已復原，剛才匯入的文字已拿掉').waitFor({ state: 'visible' });
      expect(await byId(page, 'writing-input').inputValue()).toBe('【範例】原本的內容。');
    } finally {
      await context.close();
    }
  }, 120000);

  it('單篇合併後一開始連續打字：復原鈕當場收起（假時鐘停在匯入後，10 秒遠未到、也沒有等停筆計時）；匯入文字與新字都在、次數 1 次', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('single', SINGLE), 'write', { clock: true });
    try {
      await pickFile(page, txt('範例-雨停之後.txt'));
      await dialog(page).waitFor({ state: 'visible' });
      await byId(page, 'import-text-next').click();
      await byId(page, 'import-text-confirm').click();
      await dialog(page).waitFor({ state: 'detached' });
      await page.locator('[data-node-id="only"] .tree-main').click();
      await byId(page, 'book-import-float').waitFor({ state: 'visible' });
      await page.clock.fastForward(2000); // 匯入後 2 秒：離 10 秒還很遠
      expect(await byId(page, 'book-import-undo-btn').isVisible()).toBe(true);
      await byId(page, 'writing-input').click();
      await page.keyboard.press('Control+End');
      // 假時鐘不再前進：停筆計時（600ms）與 10 秒倒數都不可能到期，只有「一改字就結算」能讓按鈕消失
      for (const ch of ['雨', '停', '了', '。']) await page.keyboard.insertText(ch);
      await byId(page, 'book-import-undo-btn').waitFor({ state: 'detached', timeout: 3000 });
      const body = await byId(page, 'writing-input').inputValue();
      expect(body.endsWith('雨停了。')).toBe(true);
      expect(body).toContain('第一章　來信');
      // 次數 1 次
      await page.goto(`${baseUrl}/p/${BOOK_ID}/stats`, { waitUntil: 'domcontentloaded' });
      await byId(page, 'stats-import-note').waitFor({ state: 'visible' });
      expect(await byId(page, 'stats-import-note').textContent()).toMatch(/^這份稿子是 \d{4} 年 \d{1,2} 月 \d{1,2} 日從文字檔匯入的。$/);
    } finally {
      await context.close();
    }
  }, 120000);

  it('單篇另外放成新的章：4 步、位置條與變成長篇提醒；「不分章」那一步仍看得到提醒；復原回到單篇', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('single', SINGLE));
    try {
      await pickFile(page, txt('範例.txt'));
      await dialog(page).waitFor({ state: 'visible' });
      await byId(page, 'book-import-how-separate').click();
      expect(await byId(page, 'import-text-next').textContent()).toBe('下一步：填章名例子');
      await byId(page, 'import-text-next').click();
      expect(await byId(page, 'import-text-step').textContent()).toBe('第 3 步，共 4 步');
      expect(await byId(page, 'book-import-bar').textContent()).toBe('會插在：這篇後面（另外放成新的章）');
      expect(await byId(page, 'import-text-back-step').textContent()).toBe('回上一步改放法');
      await byId(page, 'import-text-preview-button').click();
      await byId(page, 'import-text-summary').waitFor({ state: 'visible' });
      expect(await byId(page, 'book-import-becomes-novel').textContent()).toBe('匯入後這份稿子會變成長篇，目錄會列出每一章。');
      // 「不分章」按鈕就在同一個畫面，提醒也在：按下去前就看得到會變成長篇
      expect(await byId(page, 'import-text-no-split').isVisible()).toBe(true);
      await shot(page, '08b-單篇-另放新章預覽');
      await byId(page, 'import-text-confirm').click();
      await dialog(page).waitFor({ state: 'detached' });
      expect(await byId(page, 'book-import-done-text').textContent()).toBe('已匯入 3 章，放在這篇後面');
      expect(await page.locator('[data-testid="chapter-tree"] [data-node-id]').count()).toBe(4);
      await byId(page, 'book-import-undo-btn').click();
      await page.getByText('已復原，剛才匯入的 3 章已拿掉').waitFor({ state: 'visible' });
      expect(await page.locator('[data-testid="chapter-tree"] [data-node-id]').count()).toBe(1);
    } finally {
      await context.close();
    }
  }, 120000);

  it('找不到章名：預覽照既有說明，可直接確定匯入，全文放成一章', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('novel', FLAT));
    try {
      await pickFile(page, txt('範例.txt', '【範例】這份文字沒有章名，只有一段話。'));
      await dialog(page).waitFor({ state: 'visible' });
      await byId(page, 'import-text-next').click();
      await byId(page, 'import-text-example').fill('Chapter 1');
      await byId(page, 'import-text-preview-button').click();
      await byId(page, 'import-text-summary').waitFor({ state: 'visible' });
      expect(await byId(page, 'import-text-summary').textContent()).toBe('找不到符合這個例子的章名');
      expect(await byId(page, 'import-text-one-chapter').textContent()).toBe('確定匯入後，全文會放在一章，章名是「第一章　」。');
      await shot(page, '10-找不到章名');
      await byId(page, 'import-text-confirm').click();
      await dialog(page).waitFor({ state: 'detached' });
      expect(await byId(page, 'book-import-done-text').textContent()).toBe('已匯入 1 章，放在全書最後面');
    } finally {
      await context.close();
    }
  }, 120000);

  it('檔案讀不出來：新的小視窗字句、稿子沒有任何變動；重新選檔案可再選；取消選檔不顯示任何提示', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('novel', NOVEL));
    try {
      const before = await page.locator('[data-testid="chapter-tree"] [data-node-id]').count();
      await pickFile(page, { name: '壞檔.txt', mimeType: 'text/plain', buffer: Buffer.from([0x80, 0x80, 0xff]) });
      const failed = byId(page, 'book-import-failed');
      await failed.waitFor({ state: 'visible' });
      expect(await failed.locator('h2').textContent()).toBe('匯入文字檔');
      expect(await byId(page, 'book-import-failed-text').textContent()).toBe(
        '這個文字檔讀不出來。請換一個檔案，或把內容存成純文字檔（.txt）再試一次。',
      );
      expect(await failed.textContent()).not.toMatch(/記事本|UTF/);
      expect(await byId(page, 'book-import-failed-unchanged').textContent()).toBe('這份稿子沒有任何變動。');
      expect(await byId(page, 'book-import-retry').textContent()).toBe('重新選檔案');
      expect(await byId(page, 'book-import-failed-cancel').textContent()).toBe('取消');
      await shot(page, '10-檔案讀不出來');
      // 重新選檔案：真的再開系統選檔，換一個好檔案就進第 2 步
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), byId(page, 'book-import-retry').click()]);
      await chooser.setFiles(txt('範例.txt'));
      await dialog(page).waitFor({ state: 'visible' });
      await byId(page, 'import-text-cancel').click();
      await dialog(page).waitFor({ state: 'detached' });
      expect(await page.locator('[data-testid="chapter-tree"] [data-node-id]').count()).toBe(before);
      expect(await byId(page, 'book-import-done-text').count()).toBe(0);

      // 取消選檔：沒有檔案、沒有任何提示、沒有任何視窗
      const [cancelChooser] = await Promise.all([page.waitForEvent('filechooser'), byId(page, 'tree-import-text').click()]);
      await cancelChooser.setFiles([]);
      expect(await page.locator('[role="dialog"], [role="alertdialog"], [role="status"]').count()).toBe(0);
      expect(await page.locator('[data-testid="chapter-tree"] [data-node-id]').count()).toBe(before);
    } finally {
      await context.close();
    }
  }, 120000);

  it('10 秒：時間到提示消失、不能再復原；匯入次數照實記下，統計頁依次數換句子；復原的那次不算', async () => {
    const { context, page } = await open({ width: 390, height: 844 }, seedOf('novel', NOVEL), 'write', { clock: true });
    try {
      const importOnce = async (name) => {
        await pickFile(page, txt(name));
        await dialog(page).waitFor({ state: 'visible' });
        await byId(page, 'import-text-next').click();
        await byId(page, 'import-text-preview-button').click();
        await byId(page, 'import-text-confirm').click();
        await dialog(page).waitFor({ state: 'detached' });
      };
      // 第 1 次：不復原，10 秒到
      await importOnce('範例一.txt');
      await byId(page, 'book-import-undo-btn').waitFor({ state: 'visible' });
      await page.clock.fastForward(9000);
      expect(await byId(page, 'book-import-undo-btn').isVisible()).toBe(true);
      await page.clock.fastForward(1500);
      await byId(page, 'book-import-undo-btn').waitFor({ state: 'detached' });
      expect(await page.locator('.tree-row.is-imported').count()).toBe(0);
      // 第 2 次：按復原，不算次數
      await importOnce('範例二.txt');
      await byId(page, 'book-import-undo-btn').click();
      await page.getByText('已復原，剛才匯入的 3 章已拿掉').waitFor({ state: 'visible' });

      // 統計頁：只有 1 次，維持原句
      await page.goto(`${baseUrl}/p/${BOOK_ID}/stats`, { waitUntil: 'domcontentloaded' });
      const note = byId(page, 'stats-import-note');
      await note.waitFor({ state: 'visible' });
      expect(await note.textContent()).toMatch(/^這份稿子是 \d{4} 年 \d{1,2} 月 \d{1,2} 日從文字檔匯入的。$/);
      await shot(page, '12-統計頁-1次');

      // 第 3 次（不復原）：變 2 次，新句子
      await page.goto(`${baseUrl}/p/${BOOK_ID}/write`, { waitUntil: 'domcontentloaded' });
      await page.clock.install();
      await importOnce('範例三.txt');
      await page.clock.fastForward(10500);
      await byId(page, 'book-import-undo-btn').waitFor({ state: 'detached' });
      await page.goto(`${baseUrl}/p/${BOOK_ID}/stats`, { waitUntil: 'domcontentloaded' });
      await byId(page, 'stats-import-note').waitFor({ state: 'visible' });
      expect(await byId(page, 'stats-import-note').textContent()).toMatch(
        /^這份稿子從文字檔匯入過 2 次，最近一次是 \d{4} 年 \d{1,2} 月 \d{1,2} 日。$/,
      );
      await shot(page, '12-統計頁-2次');
    } finally {
      await context.close();
    }
  }, 180000);
});
