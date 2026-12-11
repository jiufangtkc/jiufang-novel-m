// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-166：直放換章、目錄選單、改分類、新增卡片直接編輯、版面三小修（真實點擊）。
 * 只用【範例】假稿。設了 WO166_SHOTS=資料夾 時順便存畫面截圖。
 */

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const shotsDir = process.env.WO166_SHOTS ?? '';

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

const chapter = (id, title, children) => ({
  id,
  type: 'file',
  title,
  progress: 'Draft',
  content: `【範例】${title}的正文。`,
  expanded: true,
  ...(children ? { children } : {}),
});
const volume = (id, title, children) => ({ id, type: 'folder', title, expanded: true, children });
const book = (id, nodes, extra = {}) => ({
  id,
  title: '【範例】月台上的狐狸',
  updatedLabel: '剛剛',
  bookGoal: 50000,
  shape: 'novel',
  nodes,
  cards: [],
  ...extra,
});
const card = (id, category, title, parent = null, sort = 0) => ({
  id,
  parent_id: parent,
  category,
  title,
  content: '【範例】卡片內容',
  color: '#3C3F41',
  is_collapsed: 0,
  sort_order: sort,
});

const CUSTOM = 'custom_5ce4e001';
const EMPTY_CUSTOM = 'custom_5ce4e002';
const SEED = [
  book('wo166-long', [
    volume('v1', '第一卷　出站', [
      chapter('c1', '第一章　末班車', [{ id: 's1', type: 'scene', title: '第一幕　趕不上車', content: '【範例】幕一' }]),
      chapter('c2', '第二章　剪票口'),
    ]),
    volume('v2', '第二卷　轉乘', [chapter('c3', '第三章　月台廣播')]),
  ]),
  book('wo166-single', [chapter('only', '【範例】短篇')]),
  book('wo166-thirty', [
    volume(
      'tv',
      '第一卷　長清單',
      Array.from({ length: 30 }, (_, i) => chapter(`t${i + 1}`, `第 ${i + 1} 章`)),
    ),
  ]),
  book('wo166-cards', [chapter('k1', '第一章')], {
    cards: [
      card('wo166-hero', 'character', '【範例】林夏'),
      card('wo166-pet', 'character', '【範例】林夏的貓', 'wo166-hero'),
      card('wo166-tool', CUSTOM, '【範例】舊車票'),
    ],
    categoryOrderRaw: JSON.stringify(['summary', 'character', 'world', 'timeline', 'ai_chat', CUSTOM, EMPTY_CUSTOM]),
    categoriesMetaRaw: JSON.stringify({ [CUSTOM]: '【範例】道具', [EMPTY_CUSTOM]: '【範例】地點' }),
    expandedCategoriesRaw: null,
  }),
];

describe('WO-166 順手修（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo166-browser-'));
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
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const pathOf = (page) => new URL(page.url()).pathname;
  async function shot(page, name) {
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
  }
  async function box(locator) {
    await locator.waitFor({ state: 'visible' });
    return locator.boundingBox();
  }

  const THUMBS = ['thumb-prev-button', 'thumb-tree-button', 'thumb-cards-button', 'thumb-focus-button', 'thumb-next-button'];

  it('直放：五格順序與熱區，換章不丟字，頭尾灰掉', async () => {
    const { context, page } = await open(PORTRAIT, '/p/wo166-long/write/c1');
    try {
      const boxes = [];
      for (const id of THUMBS) boxes.push(await box(byId(page, id)));
      boxes.forEach((b, i) => {
        expect(b.width, THUMBS[i]).toBeGreaterThanOrEqual(44);
        expect(b.height, THUMBS[i]).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width, THUMBS[i]).toBeLessThanOrEqual(390);
        if (i > 0) expect(b.x, THUMBS[i]).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width);
      });
      expect(await byId(page, 'chapter-prev').isVisible()).toBe(false);
      expect(await byId(page, 'thumb-prev-button').isDisabled()).toBe(true);
      await shot(page, 'ac1-直放-第一章-390x844');

      const typed = '【範例】第一章剛打的字';
      await byId(page, 'writing-input').fill(typed);
      // 正文有游標時鍵盤會收起底列，真人要先收鍵盤才按得到
      await byId(page, 'writing-input').blur();
      await byId(page, 'thumb-next-button').click();
      await page.waitForURL('**/write/c2');
      await page.locator('[data-testid="thumb-prev-button"]:not([disabled])').waitFor();
      expect(await byId(page, 'thumb-prev-button').isDisabled()).toBe(false);
      expect(await byId(page, 'thumb-next-button').isDisabled()).toBe(false);
      await shot(page, 'ac1-直放-中間章-390x844');
      await byId(page, 'thumb-prev-button').click();
      await page.waitForURL('**/write/c1');
      await expect.poll(() => byId(page, 'writing-input').inputValue()).toBe(typed);

      await byId(page, 'thumb-next-button').click();
      await page.waitForURL('**/write/c2');
      await byId(page, 'thumb-next-button').click();
      await page.waitForURL('**/write/c3');
      await page.locator('[data-testid="thumb-next-button"][disabled]').waitFor();
      expect(await byId(page, 'thumb-next-button').isDisabled()).toBe(true);
      await shot(page, 'ac1-直放-最後一章-390x844');
    } finally {
      await context.close();
    }
  }, 90000);

  it('直放單篇只有三格；橫放正文的左側三顆不蓋底部字數區', async () => {
    const single = await open(PORTRAIT, '/p/wo166-single/write/only');
    try {
      await byId(single.page, 'thumb-focus-button').waitFor({ state: 'visible' });
      expect(await byId(single.page, 'thumb-prev-button').count()).toBe(0);
      expect(await byId(single.page, 'thumb-next-button').count()).toBe(0);
      await shot(single.page, 'ac1-直放-單篇-390x844');
    } finally {
      await single.context.close();
    }

    const { context, page } = await open(LANDSCAPE, '/p/wo166-long/write/c2');
    try {
      const tree = await box(byId(page, 'toggle-tree-floating'));
      const search = await box(byId(page, 'search-open-landscape'));
      const more = await box(page.locator('.format-more-floating'));
      const status = await box(byId(page, 'status-bar'));
      const bar = await box(page.locator('.editor .topbar'));
      expect(tree.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      expect(search.y).toBeGreaterThanOrEqual(tree.y + tree.height);
      expect(more.y).toBeGreaterThanOrEqual(search.y + search.height);
      expect(more.y + more.height).toBeLessThanOrEqual(status.y);
      console.info(`橫放「⋯」底邊 ${more.y + more.height}，底部字數區頂邊 ${status.y}`);
      expect(await byId(page, 'thumb-bar').isVisible()).toBe(false);
      await shot(page, 'ac5-橫放-正文-844x390');
    } finally {
      await context.close();
    }
  }, 90000);

  const treeScroll = (page) => page.locator('[data-testid="chapter-tree"] > .scroll-pane');

  async function wheelToBottom(page) {
    const pane = await box(treeScroll(page));
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
    await page.mouse.wheel(0, 20000);
  }

  for (const [label, bookId] of [
    ['三層', 'wo166-long'],
    ['三十章', 'wo166-thirty'],
  ]) {
    it(`橫放目錄頁（${label}）：捲到底「新增卷」完整看得到，整理模式最後一列不被遮`, async () => {
      const { context, page } = await open(LANDSCAPE, `/p/${bookId}/write`);
      try {
        const addVolume = treeScroll(page).getByRole('button', { name: /新增卷/ });
        await wheelToBottom(page);
        await expect
          .poll(async () => {
            const target = await box(addVolume);
            const tools = await box(byId(page, 'tree-tools'));
            return target.y + target.height <= tools.y + 0.5;
          })
          .toBe(true);
        await shot(page, `ac5-橫放-目錄到底-${label}-844x390`);

        await byId(page, 'organize-toggle').click();
        await wheelToBottom(page);
        const last = page.locator('[data-testid="chapter-tree"] [data-node-id]').last();
        await expect
          .poll(async () => {
            const row = await box(last);
            const dock = await box(page.locator('.organize-dock'));
            return row.y + row.height <= dock.y + 0.5;
          })
          .toBe(true);
        await shot(page, `ac5-橫放-整理到底-${label}-844x390`);
      } finally {
        await context.close();
      }
    }, 90000);
  }

  /** 開一章再回目錄，讓那一列處於選取狀態、露出「⋮」。 */
  async function openRowMenu(page, bookId, nodeId, title) {
    await page.locator(`[data-node-id="${nodeId}"] .tree-main`).click();
    await page.waitForURL(`**/p/${bookId}/write/${nodeId}`);
    await byId(page, 'thumb-tree-button').click();
    await page.waitForURL(`**/p/${bookId}/write`);
    await button(page, `${title}的更多操作`).click();
    await byId(page, 'node-menu').waitFor({ state: 'visible' });
  }

  it('手機單列選單：章可以移到別卷並復原；幕沒有這一項', async () => {
    const { context, page } = await open(PORTRAIT, '/p/wo166-long/write');
    try {
      await openRowMenu(page, 'wo166-long', 'c2', '第二章　剪票口');
      const menu = byId(page, 'node-menu');
      expect(await button(menu, '移到別卷…').count()).toBe(1);
      await shot(page, 'ac3-直放-單列選單-390x844');
      await button(menu, '移到別卷…').click();
      await button(byId(page, 'volume-menu'), '第二卷　轉乘').click();
      const order = async () => {
        const rows = await page.locator('[data-testid="chapter-tree"] [data-node-id]').all();
        return Promise.all(rows.map((row) => row.getAttribute('data-node-id')));
      };
      expect(await order()).toEqual(['v1', 'c1', 's1', 'v2', 'c3', 'c2']);
      await byId(page, 'tree-undo-btn').click();
      expect(await order()).toEqual(['v1', 'c1', 's1', 'c2', 'v2', 'c3']);

      await openRowMenu(page, 'wo166-long', 's1', '第一幕　趕不上車');
      expect(await button(byId(page, 'node-menu'), '改名').count()).toBe(1);
      expect(await button(byId(page, 'node-menu'), '移到別卷…').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  it('沒有卷的稿子不顯示「移到別卷…」', async () => {
    const { context, page } = await open(PORTRAIT, '/p/wo166-single/write');
    try {
      await openRowMenu(page, 'wo166-single', 'only', '【範例】短篇');
      expect(await button(byId(page, 'node-menu'), '改名').count()).toBe(1);
      expect(await button(byId(page, 'node-menu'), '移到別卷…').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  it('整理目錄的「更多」沒有改名、上移、下移，其他項目還在', async () => {
    const { context, page } = await open(PORTRAIT, '/p/wo166-long/write');
    try {
      await byId(page, 'organize-toggle').click();
      await page.locator('[data-node-id="c2"] .tree-main').click();
      await button(page.locator('.organize-actions'), '更多').click();
      const menu = byId(page, 'node-menu');
      await menu.waitFor({ state: 'visible' });
      for (const name of ['改名', '上移', '下移']) expect(await button(menu, name).count(), name).toBe(0);
      expect(await button(menu, '移到別卷…').count()).toBe(1);
      expect(await button(menu, '在下方新增一章').count()).toBe(1);
      await shot(page, 'ac3-直放-整理更多-390x844');
    } finally {
      await context.close();
    }
  }, 90000);

  const titleFocused = (page) => page.locator('[data-testid="card-editor-title-input"]:focus');

  it('新增卡片、子卡片直接打標題；複製仍停在預覽', async () => {
    const { context, page } = await open(PORTRAIT, '/p/wo166-cards/cards');
    try {
      await byId(page, 'category-row-world').click();
      expect(await button(page, '新增卡片').count()).toBe(1);
      await shot(page, 'ac5-直放-空分類-390x844');
      await byId(page, 'add-card-btn').click();
      await titleFocused(page).waitFor({ state: 'visible' });
      await byId(page, 'card-editor-cancel-btn').click();
      // 與看卡片抽屜相同：取消後空白卡片仍在
      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-add-subcard-btn').click();
      await titleFocused(page).waitFor({ state: 'visible' });
      await byId(page, 'card-editor-cancel-btn').click();
      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-duplicate-btn').click();
      await byId(page, 'card-editor-start-edit-btn').waitFor({ state: 'visible' });
      expect(await byId(page, 'card-editor-title-input').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  for (const [label, viewport] of [
    ['直放', PORTRAIT],
    ['橫放', LANDSCAPE],
  ]) {
    it(`${label}：有子卡片的卡片改分類，子卡片一起走`, async () => {
      const { context, page } = await open(viewport, '/p/wo166-cards/cards');
      const size = `${viewport.width}x${viewport.height}`;
      try {
        await byId(page, 'category-row-character').click();
        await byId(page, 'card-select-wo166-hero').click();
        // 直放的「⋯」在拇指區，橫放在卡片內容頁
        await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
        await shot(page, `ac2-${label}-卡片選單-${size}`);
        await byId(page, 'card-menu-move-btn').click();
        await byId(page, 'quick-idea-move-note').waitFor({ state: 'visible' });
        await shot(page, `ac2-${label}-選分類-${size}`);
        await byId(page, 'quick-idea-move-to-world').click();
        await byId(page, 'category-cards-empty').waitFor({ state: 'visible' });
      } finally {
        await context.close();
      }
    }, 90000);
  }

  for (const [label, viewport] of [
    ['直放', PORTRAIT],
    ['橫放', LANDSCAPE],
  ]) {
    it(`${label}：每種空分類都只有一顆「新增卡片」`, async () => {
      const { context, page } = await open(viewport, '/p/wo166-cards/cards');
      try {
        for (const id of ['summary', 'world', 'timeline', EMPTY_CUSTOM]) {
          await byId(page, `category-row-${id}`).click();
          await byId(page, 'category-cards-empty').waitFor({ state: 'visible' });
          expect(await button(page, '新增卡片').count(), id).toBe(1);
          if (id === 'timeline') await shot(page, `ac5-${label}-時間軸空分類-${viewport.width}x${viewport.height}`);
          await button(page, '返回分類清單').click();
        }
      } finally {
        await context.close();
      }
    }, 90000);
  }

  it('自訂分類刪除被擋，把卡片改分類後就能刪', async () => {
    const { context, page } = await open(PORTRAIT, '/p/wo166-cards/cards');
    try {
      await byId(page, 'organize-categories-btn').click();
      // 分類內還有卡片時，刪除鈕是灰的（被擋）
      expect(await byId(page, `category-delete-btn-${CUSTOM}`).isDisabled()).toBe(true);
      await byId(page, 'category-manager-done-btn').click();

      await byId(page, `category-row-${CUSTOM}`).click();
      await byId(page, 'card-select-wo166-tool').click();
      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-move-btn').click();
      await byId(page, 'quick-idea-move-sheet').waitFor({ state: 'visible' });
      expect(await byId(page, 'quick-idea-move-note').count()).toBe(0);
      await byId(page, 'quick-idea-move-to-world').click();
      await byId(page, 'category-cards-empty').waitFor({ state: 'visible' });
      await button(page, '返回分類清單').click();

      await byId(page, 'organize-categories-btn').click();
      await byId(page, `category-delete-btn-${CUSTOM}`).click();
      await byId(page, `category-manager-item-${CUSTOM}`).waitFor({ state: 'detached' });
    } finally {
      await context.close();
    }
  }, 90000);
});
