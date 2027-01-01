// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-184：目錄拖寬的實際操作（真實滑鼠與觸控輸入）。只用【範例】假稿。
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
  '.wasm': 'application/wasm',
};

const BOOK_ID = 'wo184-book';
const KEY = 'jiufang-novel-m.tree-sidebar-width.v1';
const SEED = [
  {
    id: BOOK_ID,
    title: '【範例】月台上的狐狸',
    updatedLabel: '剛剛',
    bookGoal: 50000,
    shape: 'novel',
    cards: [],
    nodes: [
      { id: 'c1', type: 'file', title: '第一章　末班車開走以後那隻狐狸仍然坐在長椅底下', progress: 'Draft', expanded: true, content: '【範例】正文。\n'.repeat(80) },
      { id: 'c2', type: 'file', title: '第二章　剪票口', progress: 'Draft', expanded: true, content: '【範例】正文。' },
    ],
  },
];

describe('WO-184 目錄拖寬（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo184-browser-'));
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
  }, 180000);

  afterAll(async () => {
    await browser?.close();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  async function open(viewport, touch = false, savedWidth = '') {
    const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
    await context.addInitScript(
      ({ projects, savedWidth, key }) => {
        const store = window.localStorage;
        if (store.getItem('jiufang-novel-m.outline.v1')) return;
        store.setItem('jiufang-novel-m.outline.v1', projects);
        if (savedWidth) store.setItem(key, savedWidth);
        store.setItem('jiufang-novel-m.onboarding.v1', JSON.stringify({ status: 'done', at: '2026-12-10T00:00:00+08:00' }));
        store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
      },
      { projects: JSON.stringify(SEED), savedWidth, key: KEY },
    );
    const page = await context.newPage();
    await page.goto(`${baseUrl}/p/${BOOK_ID}/write/c1`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('writing-input').waitFor({ state: 'visible' });
    return { context, page };
  }

  const handle = (page) => page.getByTestId('tree-resize-handle');
  const treeWidth = async (page) => Math.round((await page.getByTestId('chapter-tree').boundingBox()).width);
  const stored = async (context) =>
    (await context.storageState()).origins[0].localStorage.find((item) => item.name === KEY)?.value ?? null;

  async function mouseDrag(page, dx) {
    const box = await handle(page).boundingBox();
    const x = box.x + 6;
    await page.mouse.move(x, 300);
    await page.mouse.down();
    await page.mouse.move(x + dx, 340, { steps: 10 });
    await page.mouse.up();
  }

  it('滑鼠：拖到最大與最小、不選字、重新整理保留、雙擊恢復預設', async () => {
    const { context, page } = await open({ width: 1440, height: 900 });
    try {
      expect(await treeWidth(page)).toBe(280);
      await mouseDrag(page, 600);
      expect(await treeWidth(page)).toBe(480);
      expect(await stored(context)).toBe('480');
      await page.waitForFunction(() => String(window.getSelection()) === '');
      expect(await page.locator('html').getAttribute('class')).not.toContain('is-tree-resizing');

      await page.reload();
      await page.getByTestId('writing-input').waitFor({ state: 'visible' });
      expect(await treeWidth(page)).toBe(480);

      await mouseDrag(page, -600);
      expect(await treeWidth(page)).toBe(200);

      await handle(page).dblclick({ position: { x: 6, y: 300 } });
      expect(await treeWidth(page)).toBe(280);
      expect(await stored(context)).toBe('280');
      await page.reload();
      await page.getByTestId('writing-input').waitFor({ state: 'visible' });
      expect(await treeWidth(page)).toBe(280);
      // 章節順序沒有被拖動
      const ids = await page.locator('[data-testid="chapter-tree"] [data-node-id]').all();
      expect(await Promise.all(ids.map((row) => row.getAttribute('data-node-id')))).toEqual(['c1', 'c2']);
    } finally {
      await context.close();
    }
  }, 120000);

  /**
   * 現行側欄規則下，空間不夠之前右欄就先收起、或目錄先浮出，常駐目錄放得下 480。
   * 所以這裡檢查的是：右欄讓位、偏好不變、正文保得住、目錄浮出時沒有邊線、放寬後恢復。
   * 寬度收斂的計算另由 treeSidebarWidth.wo184.test.ts 檢查。
   */
  it('視窗變窄時右欄先讓位、偏好不變；浮出的目錄沒有邊線，放寬後恢復', async () => {
    const { context, page } = await open({ width: 1440, height: 900 });
    const asideClass = () => page.getByTestId('write-aside').getAttribute('class');
    /** 正文至少 20 字（每字 18.5px）加左右內距 64px，而且沒有被推出視窗。 */
    const expectBodyUsable = async (viewportWidth) => {
      const editor = await page.getByTestId('editor-pane').boundingBox();
      expect(editor.width).toBeGreaterThanOrEqual(20 * 18.5 + 64);
      expect(editor.x + editor.width).toBeLessThanOrEqual(viewportWidth + 0.5);
    };
    try {
      await mouseDrag(page, 600);
      expect(await asideClass()).toContain('is-open');
      expect(await treeWidth(page)).toBe(480);
      await expectBodyUsable(1440);

      // 1082 是 100% 字級下目錄仍常駐的最窄寬度
      for (const width of [1100, 1082]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(asideClass).toContain('is-closed');
        await expect.poll(() => treeWidth(page)).toBe(480);
        expect(await stored(context)).toBe('480');
        await expectBodyUsable(width);
      }

      await page.setViewportSize({ width: 1024, height: 800 });
      await handle(page).waitFor({ state: 'detached' });
      await page.getByTestId('toggle-tree-topbar').click();
      await page.getByTestId('chapter-tree').waitFor({ state: 'visible' });
      expect(await treeWidth(page)).toBe(280);
      expect(await handle(page).count()).toBe(0);
      expect(await stored(context)).toBe('480');

      await page.setViewportSize({ width: 1440, height: 900 });
      await expect.poll(asideClass).toContain('is-open');
      await expect.poll(() => treeWidth(page)).toBe(480);
      await handle(page).waitFor({ state: 'visible' });
    } finally {
      await context.close();
    }
  }, 120000);

  it('觸控：感應寬 44、手指拖曳與雙點', async () => {
    const { context, page } = await open({ width: 1180, height: 820 }, true);
    try {
      const box = await handle(page).boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      const cdp = await context.newCDPSession(page);
      const touch = (type, x) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 400 }] });
      const x = box.x + 22;
      await touch('touchStart', x);
      for (let step = 1; step <= 10; step += 1) await touch('touchMove', x + step * 10);
      await touch('touchEnd');
      await expect.poll(() => treeWidth(page)).toBe(380);

      const after = await handle(page).boundingBox();
      await page.touchscreen.tap(after.x + 22, 400);
      await page.touchscreen.tap(after.x + 22, 400);
      await expect.poll(() => treeWidth(page)).toBe(280);
    } finally {
      await context.close();
    }
  }, 120000);

  /** 每顆按鈕整顆都在目錄裡。能不能點到，另外用真實點擊確認。 */
  async function expectInsideTree(page, buttons) {
    const tree = await page.getByTestId('chapter-tree').boundingBox();
    const all = await buttons.all();
    expect(all.length).toBeGreaterThan(0);
    for (const button of all) {
      const box = await button.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(tree.x - 0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(tree.x + tree.width + 0.5);
    }
  }

  for (const [label, touch] of [
    ['滑鼠', false],
    ['觸控', true],
  ]) {
    it(`${label}：目錄 200px 時分頁、工具列、整理列都點得到，能進入多選`, async () => {
      const { context, page } = await open({ width: 1440, height: 900 }, touch, '200');
      try {
        expect(await treeWidth(page)).toBe(200);
        await expectInsideTree(page, page.locator('.tree-search-tab'));
        await expectInsideTree(page, page.locator('[data-testid="tree-tools"] button'));
        await page.getByTestId('organize-toggle').click();
        await expectInsideTree(page, page.locator('.organize-actions button'));
        await page.getByTestId('organize-multi').click();
        await page.getByTestId('multi-dock').waitFor({ state: 'visible' });
        await expectInsideTree(page, page.locator('[data-testid="multi-dock"] button'));
      } finally {
        await context.close();
      }
    }, 120000);
  }

  it('觸控：目錄拉寬時，點正文行首進得了正文，從行首滑動能捲動', async () => {
    const { context, page } = await open({ width: 1180, height: 820 }, true, '480');
    try {
      expect(await treeWidth(page)).toBe(480);
      const input = await page.getByTestId('writing-input').boundingBox();
      // 正文左內距 32px，文字由此開始
      const textStart = input.x + 32;
      const box = await handle(page).boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(textStart + 0.5);

      await page.touchscreen.tap(textStart + 2, input.y + 30);
      await page.locator('[data-testid="writing-input"]:focus').waitFor();

      const cdp = await context.newCDPSession(page);
      const touch = (type, y) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: y === undefined ? [] : [{ x: textStart + 2, y }],
        });
      await touch('touchStart', input.y + 300);
      for (let step = 1; step <= 10; step += 1) await touch('touchMove', input.y + 300 - step * 25);
      await touch('touchEnd');
      await page.waitForFunction(() => document.querySelector('[data-testid="writing-input"]').scrollTop > 0);
      expect(await treeWidth(page)).toBe(480);
    } finally {
      await context.close();
    }
  }, 120000);

  for (const [label, viewport, layout] of [
    ['手機直拿', { width: 390, height: 844 }, 'phone-portrait'],
    ['手機橫拿', { width: 844, height: 390 }, 'phone-landscape'],
    ['中等版面', { width: 820, height: 1180 }, 'medium'],
  ]) {
    it(`${label}沒有拖曳邊線`, async () => {
      const { context, page } = await open(viewport, true);
      try {
        await page.locator(`html[data-layout="${layout}"]`).waitFor();
        expect(await handle(page).count()).toBe(0);
      } finally {
        await context.close();
      }
    }, 120000);
  }
});
