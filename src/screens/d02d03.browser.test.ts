// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * D-02＋D-03 真實點擊瀏覽器測試：
 * - D-02：資料集（新增卡片／子卡片）、看卡片抽屜（新增卡片）、時間線（新增事件／子卡片）游標皆停在標題；
 *   複製卡片停在預覽；既有卡片編輯維持既有游標行為。
 * - D-03：橫放未打字（844×390、844×360）左側三顆（目錄、搜尋、「⋯」）中心距一致且不重疊、不壓底部字數區；
 *   打字中、側欄開啟、專注模式位置規則與改前相同。
 */

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const d03ShotPath = process.env.D03_SHOT_PATH ?? '';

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

const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const LANDSCAPE_SHORT = { width: 844, height: 360 };
const LANDSCAPE_TYPING = { width: 844, height: 220 };

const SEED = [
  {
    id: 'd02-book',
    title: '【範例】月台上的狐狸',
    updatedLabel: '剛剛',
    bookGoal: 50000,
    shape: 'novel',
    nodes: [
      {
        id: 'v1',
        type: 'folder',
        title: '第一卷　出站',
        expanded: true,
        children: [
          {
            id: 'c1',
            type: 'file',
            title: '第一章　末班車',
            progress: 'Draft',
            content: '【範例】第一章的正文內容。',
            expanded: true,
          },
        ],
      },
    ],
    cards: [
      {
        id: 'd02-hero',
        parent_id: null,
        category: 'character',
        title: '【範例】林夏',
        content: '【範例】既有的角色說明',
        color: '#3C3F41',
        is_collapsed: 0,
        sort_order: 0,
      },
      {
        id: 'd02-ev1',
        parent_id: null,
        category: 'timeline',
        title: '【範例】月台初遇',
        content: '【範例】既有的時間線事件內容',
        color: '#3C3F41',
        is_collapsed: 0,
        sort_order: 0,
        storyTime: '第一天夜裡',
        timelineOrder: 1000,
        chapterId: 'c1',
      },
    ],
  },
];

describe('D-02＋D-03（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'd02d03-browser-'));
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

  async function open(viewport, route) {
    const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
    await context.addInitScript(
      ({ projects }) => {
        const store = window.localStorage;
        if (store.getItem('jiufang-novel-m.outline.v1')) return;
        store.setItem('jiufang-novel-m.outline.v1', projects);
        store.setItem('jiufang-novel-m.onboarding.v1', JSON.stringify({ status: 'done', at: '2026-12-10T00:00:00+08:00' }));
        store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
      },
      { projects: JSON.stringify(SEED) },
    );
    const page = await context.newPage();
    await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
    return { context, page };
  }

  const byId = (page, testId) => page.locator(`[data-testid="${testId}"]`);
  async function box(locator) {
    await locator.waitFor({ state: 'visible' });
    return locator.boundingBox();
  }

  it('D-02 資料集：新增卡片、新增子卡片游標在標題；複製停預覽；既有卡片編輯不自動停標題', async () => {
    const { context, page } = await open(PORTRAIT, '/p/d02-book/cards');
    try {
      await byId(page, 'category-row-character').click();
      await byId(page, 'add-card-btn').click();
      await page.locator('[data-testid="card-editor-title-input"]:focus').waitFor({ state: 'visible' });
      await byId(page, 'card-editor-cancel-btn').click();

      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-add-subcard-btn').click();
      await page.locator('[data-testid="card-editor-title-input"]:focus').waitFor({ state: 'visible' });
      await byId(page, 'card-editor-cancel-btn').click();

      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-duplicate-btn').click();
      await byId(page, 'card-editor-start-edit-btn').waitFor({ state: 'visible' });
      expect(await byId(page, 'card-editor-title-input').count()).toBe(0);

      await page.getByRole('button', { name: '返回卡片清單' }).click();
      await byId(page, 'card-select-d02-hero').click();
      await byId(page, 'card-editor-start-edit-btn').click();
      await byId(page, 'card-editor-title-input').waitFor({ state: 'visible' });
      expect(await page.locator('[data-testid="card-editor-title-input"]:focus').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  it('D-02 看卡片抽屜：新增卡片游標在標題；開啟既有卡片編輯維持游標在內容欄', async () => {
    const first = await open(PORTRAIT, '/p/d02-book/write/c1');
    try {
      await byId(first.page, 'thumb-cards-button').click();
      await byId(first.page, 'writing-add-card-btn').waitFor({ state: 'visible' });
      await byId(first.page, 'writing-add-card-btn').click();

      await first.page
        .locator('[data-testid="writing-cards-drawer"] [data-testid="card-editor-title-input"]:focus')
        .waitFor({ state: 'visible' });
      expect(
        await first.page
          .locator('[data-testid="writing-cards-drawer"] [data-testid="card-editor-content-textarea"]:focus')
          .count(),
      ).toBe(0);

      // 按「取消」回預覽後再按「編輯」：應維持既有卡片行為（游標進內容欄）
      await byId(first.page, 'card-editor-cancel-btn').click();
      await byId(first.page, 'card-editor-start-edit-btn').click();
      await first.page
        .locator('[data-testid="writing-cards-drawer"] [data-testid="card-editor-content-textarea"]:focus')
        .waitFor({ state: 'visible' });
      expect(
        await first.page
          .locator('[data-testid="writing-cards-drawer"] [data-testid="card-editor-title-input"]:focus')
          .count(),
      ).toBe(0);
    } finally {
      await first.context.close();
    }

    // 打開原本就存在的既有卡片並按「編輯」：游標維持在內容欄
    const second = await open(PORTRAIT, '/p/d02-book/write/c1');
    try {
      await byId(second.page, 'thumb-cards-button').click();
      await byId(second.page, 'card-select-d02-hero').click();
      await byId(second.page, 'card-editor-start-edit-btn').click();
      await second.page
        .locator('[data-testid="writing-cards-drawer"] [data-testid="card-editor-content-textarea"]:focus')
        .waitFor({ state: 'visible' });
      expect(
        await second.page
          .locator('[data-testid="writing-cards-drawer"] [data-testid="card-editor-title-input"]:focus')
          .count(),
      ).toBe(0);
    } finally {
      await second.context.close();
    }
  }, 90000);

  it('D-02 時間線：新增事件、新增子卡片游標在標題；複製停預覽；既有事件編輯不自動停標題', async () => {
    const { context, page } = await open(PORTRAIT, '/p/d02-book/cards/timeline');
    try {
      await byId(page, 'timeline-add-event-btn').click();
      await page.locator('[data-testid="card-editor-title-input"]:focus').waitFor({ state: 'visible' });
      await byId(page, 'card-editor-cancel-btn').click();

      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-add-subcard-btn').click();
      await page.locator('[data-testid="card-editor-title-input"]:focus').waitFor({ state: 'visible' });
      await byId(page, 'card-editor-cancel-btn').click();

      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-duplicate-btn').click();
      await byId(page, 'card-editor-start-edit-btn').waitFor({ state: 'visible' });
      expect(await byId(page, 'card-editor-title-input').count()).toBe(0);

      await byId(page, 'timeline-detail-back-btn').click();
      await byId(page, 'timeline-card-btn-d02-ev1').click();
      await byId(page, 'card-editor-start-edit-btn').click();
      await byId(page, 'card-editor-title-input').waitFor({ state: 'visible' });
      expect(await page.locator('[data-testid="card-editor-title-input"]:focus').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  async function measureLeftThreeButtons(page) {
    const tree = await box(byId(page, 'toggle-tree-floating'));
    const search = await box(byId(page, 'search-open-landscape'));
    const more = await box(page.locator('.format-more-floating'));
    const status = await box(byId(page, 'status-bar'));
    const bar = await box(page.locator('.editor .topbar'));

    const treeCenter = tree.y + tree.height / 2;
    const searchCenter = search.y + search.height / 2;
    const moreCenter = more.y + more.height / 2;
    const d1 = searchCenter - treeCenter;
    const d2 = moreCenter - searchCenter;

    expect(tree.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    expect(search.y).toBeGreaterThanOrEqual(tree.y + tree.height);
    expect(more.y).toBeGreaterThanOrEqual(search.y + search.height);
    expect(more.y + more.height).toBeLessThanOrEqual(status.y);
    expect(Math.abs(d1 - d2)).toBeLessThanOrEqual(1);

    return { tree, search, more, status, bar, d1, d2 };
  }

  it('D-03 橫放 844×390 與 844×360 未打字：左側三顆中心距相等、不重疊且不蓋底部字數區', async () => {
    const normal = await open(LANDSCAPE, '/p/d02-book/write/c1');
    try {
      const m = await measureLeftThreeButtons(normal.page);
      console.info(
        `844x390 左側三顆中心距：目錄→搜尋=${m.d1.toFixed(1)}px、搜尋→⋯=${m.d2.toFixed(1)}px；⋯底=${(m.more.y + m.more.height).toFixed(1)}px、字數區頂=${m.status.y.toFixed(1)}px`,
      );
      if (d03ShotPath) {
        mkdirSync(path.dirname(d03ShotPath), { recursive: true });
        await normal.page.screenshot({ path: d03ShotPath });
      }
    } finally {
      await normal.context.close();
    }

    const short = await open(LANDSCAPE_SHORT, '/p/d02-book/write/c1');
    try {
      const m = await measureLeftThreeButtons(short.page);
      console.info(
        `844x360 左側三顆中心距：目錄→搜尋=${m.d1.toFixed(1)}px、搜尋→⋯=${m.d2.toFixed(1)}px；⋯底=${(m.more.y + m.more.height).toFixed(1)}px、字數區頂=${m.status.y.toFixed(1)}px`,
      );
    } finally {
      await short.context.close();
    }
  }, 90000);

  it('D-03 橫放側欄開關、專注模式與打字中（landscape-writing）位置與改前相同', async () => {
    const { context, page } = await open(LANDSCAPE, '/p/d02-book/write/c1');
    try {
      const treeBtn = byId(page, 'toggle-tree-floating');
      const searchBtn = byId(page, 'search-open-landscape');
      const moreBtn = page.locator('.format-more-floating');

      // 1. 開目錄側欄：三顆先收起；關掉後回來且間距仍平均
      await treeBtn.click();
      await byId(page, 'close-tree-pane').waitFor({ state: 'visible' });
      expect(await treeBtn.isVisible()).toBe(false);
      expect(await searchBtn.isVisible()).toBe(false);
      expect(await moreBtn.isVisible()).toBe(false);
      await byId(page, 'close-tree-pane').click();
      await measureLeftThreeButtons(page);

      // 2. 開看卡片側欄：三顆先收起；關掉後回來
      await byId(page, 'toggle-cards-landscape').click();
      await byId(page, 'close-cards-drawer').waitFor({ state: 'visible' });
      expect(await treeBtn.isVisible()).toBe(false);
      expect(await searchBtn.isVisible()).toBe(false);
      expect(await moreBtn.isVisible()).toBe(false);
      await byId(page, 'close-cards-drawer').click();
      await measureLeftThreeButtons(page);

      // 3. 專注模式：三顆全隱藏；橫放退出鈕需點兩次才離開，離開後三顆回來
      await byId(page, 'toggle-focus-landscape').click();
      await byId(page, 'exit-focus-mode').waitFor({ state: 'visible' });
      expect(await treeBtn.isVisible()).toBe(false);
      expect(await searchBtn.isVisible()).toBe(false);
      expect(await moreBtn.isVisible()).toBe(false);
      await byId(page, 'exit-focus-mode').click();
      await byId(page, 'exit-focus-mode').click();
      await measureLeftThreeButtons(page);

      // 4. 打字中（landscape-writing）：「⋯」移到左上 top:8px、目錄居中、搜尋在 50%+28px
      await byId(page, 'writing-input').click();
      await page.setViewportSize(LANDSCAPE_TYPING);
      await page.waitForFunction(
        () =>
          document.documentElement.classList.contains('landscape-writing') &&
          document.documentElement.getAttribute('data-layout') === 'phone-landscape',
      );
      await page.locator('.editor .topbar').waitFor({ state: 'hidden' });

      const moreTyping = await box(moreBtn);
      const treeTyping = await box(treeBtn);
      const searchTyping = await box(searchBtn);
      expect(moreTyping.y).toBeLessThanOrEqual(12);
      expect(Math.abs(treeTyping.y + treeTyping.height / 2 - 110)).toBeLessThanOrEqual(2);
      expect(Math.abs(searchTyping.y - 138)).toBeLessThanOrEqual(2);
    } finally {
      await context.close();
    }
  }, 90000);
});
