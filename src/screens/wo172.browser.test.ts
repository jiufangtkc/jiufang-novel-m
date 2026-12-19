import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, Locator, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error 共用的瀏覽器啟動腳本未提供型別宣告。
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

const WIDE = { width: 1280, height: 800 };
const PORTRAIT = { width: 390, height: 844 };

const scene = (id: string, title: string) => ({
  id,
  type: 'scene',
  title,
  progress: 'Draft',
  content: `【範例】${title}正文。`,
});

const chapter = (id: string, title: string, children?: readonly object[]) => ({
  id,
  type: 'file',
  title,
  progress: 'Draft',
  content: `【範例】${title}正文。`,
  expanded: true,
  ...(children ? { children } : {}),
});

const volume = (id: string, title: string, children: readonly object[]) => ({
  id,
  type: 'folder',
  title,
  expanded: true,
  children,
});

const book = (id: string, nodes: readonly object[], extra = {}) => ({
  id,
  title: '【範例】車站夜行',
  updatedLabel: '剛剛',
  bookGoal: 50000,
  shape: 'novel',
  nodes,
  cards: [],
  ...extra,
});

const card = (
  id: string,
  category: string,
  title: string,
  parent: string | null = null,
  sort = 0,
) => ({
  id,
  parent_id: parent,
  category,
  title,
  content: `【範例】${title}內容`,
  color: '#3C3F41',
  is_collapsed: 0,
  sort_order: sort,
});

const SEED = [
  book('wo172-book', [
    volume('v1', '第一卷　進站', [
      chapter('c1', '第一章　月台', [
        scene('s1', '第一幕　等車'),
        scene('s2', '第二幕　進車廂'),
      ]),
      chapter('c2', '第二章　終點站'),
    ]),
  ], {
    cards: [
      card('card-a', 'character', '【範例】林夏', null, 0),
      card('card-a1', 'character', '【範例】林夏的懷錶', 'card-a', 0),
      card('card-a1x', 'character', '【範例】懷錶的刻字', 'card-a1', 0),
      card('card-b', 'character', '【範例】沈舟', null, 1),
      card('card-c', 'character', '【範例】顧微', null, 2),
      card('card-w1', 'world', '【範例】舊月台', null, 0),
    ],
  }),
];

const byId = (page: Page, testId: string) => page.getByTestId(testId);
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const row = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);

async function childOrder(page: Page, id: string) {
  const rows = await row(page, id).locator('..').locator(':scope > ul.tree-list > li > [data-node-id]').all();
  return Promise.all(rows.map((item) => item.getAttribute('data-node-id')));
}

async function centerOf(locator: Locator) {
  await locator.waitFor({ state: 'visible' });
  const box = await locator.boundingBox();
  if (!box) throw new Error('無法取得目標元件位置');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

async function dragMouse(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
}

describe('WO-172 卡片拖曳成子卡片與幕右鍵新增一幕（真實瀏覽器）', () => {
  let outDir = '';
  let server: ReturnType<typeof createServer> | undefined;
  let baseUrl = '';
  let browser: Browser | undefined;

  beforeAll(async () => {
    const pw = loadPlaywright();
    const executablePath = resolveChromiumExecutable(pw);
    expect(executablePath, '找不到本機 Chromium 執行檔').toBeTruthy();

    const appVersion = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
    const { build } = await import('vite');
    const react = (await import('@vitejs/plugin-react')).default;
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo172-browser-'));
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
    const httpServer = server;
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(0, '127.0.0.1', resolve);
    });
    const address = httpServer.address();
    if (!address || typeof address === 'string') throw new Error('無法取得測試伺服器的連接埠');
    baseUrl = `http://127.0.0.1:${address.port}`;
    browser = await pw.chromium.launch({ executablePath, args: ['--no-sandbox'] });
  }, 180000);

  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  async function open(
    viewport: { width: number; height: number },
    route: string,
    touch = false,
  ) {
    if (!browser) throw new Error('測試瀏覽器尚未啟動');
    const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
    await context.addInitScript(
      ({ projects }) => {
        const store = window.localStorage;
        if (store.getItem('jiufang-novel-m.outline.v1')) return;
        store.setItem('jiufang-novel-m.outline.v1', projects);
        store.setItem('jiufang-novel-m.onboarding.v1', JSON.stringify({ status: 'done', at: '2026-12-18T00:00:00+08:00' }));
        store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
      },
      { projects: JSON.stringify(SEED) },
    );
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
      return { context, page };
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  it('卡片清單：拖曳成子卡片、帶入子孫、展開折疊母卡、防拖入自己／子孫與保留單擊', async () => {
    const { context, page } = await open(WIDE, '/p/wo172-book/cards');
    try {
      await byId(page, 'category-row-character').click();
      await byId(page, 'card-row-card-a').waitFor({ state: 'visible' });

      // 單擊選取卡片與折疊箭頭仍照常運作
      await byId(page, 'card-select-card-a').click();
      expect(await byId(page, 'card-select-card-a').getAttribute('aria-current')).toBe('true');
      const detailHeading = page.locator('.card-detail-pane .card-detail-heading');
      await detailHeading.waitFor({ state: 'visible' });
      expect(await detailHeading.textContent()).toBe('【範例】林夏');
      await byId(page, 'card-toggle-card-a').click();
      expect(await byId(page, 'card-row-card-a1').count()).toBe(0);
      await byId(page, 'card-toggle-card-a').click();
      await byId(page, 'card-row-card-a1').waitFor({ state: 'visible' });

      // 拖曳帶子卡的 A 放到 B 上，途中 B 顯示可放入高亮，放開後 A 與 A1 成為 B 的子孫
      const posA = await centerOf(byId(page, 'card-row-card-a'));
      const posB = await centerOf(byId(page, 'card-row-card-b'));
      await dragMouse(page, posA, posB);
      expect(await byId(page, 'card-row-card-b').getAttribute('data-drop-target')).toBe('true');
      await page.mouse.up();

      expect(await byId(page, 'card-row-card-a').getAttribute('data-level')).toBe('1');
      expect(await byId(page, 'card-row-card-a1').getAttribute('data-level')).toBe('2');

      // 切換分類再切回來，仍維持父子關係
      await byId(page, 'category-row-world').click();
      await byId(page, 'card-row-card-w1').waitFor({ state: 'visible' });
      await byId(page, 'category-row-character').click();
      expect(await byId(page, 'card-row-card-a').getAttribute('data-level')).toBe('1');
      expect(await byId(page, 'card-row-card-a1').getAttribute('data-level')).toBe('2');

      // 禁止拖進自己的子孫（B -> A）且按 Esc 取消不留殘影
      const nextPosB = await centerOf(byId(page, 'card-row-card-b'));
      const nextPosA = await centerOf(byId(page, 'card-row-card-a'));
      await dragMouse(page, nextPosB, nextPosA);
      expect(await byId(page, 'card-row-card-a').getAttribute('data-drop-target')).toBeNull();
      await page.keyboard.press('Escape');
      expect(await byId(page, 'card-drag-ghost').count()).toBe(0);
      await page.mouse.up();
      expect(await byId(page, 'card-row-card-b').getAttribute('data-level')).toBe('0');

      // 先收合母卡 B，再把 C 拖入已收合的母卡 B -> 自動展開並顯示 C
      await byId(page, 'card-toggle-card-b').click();
      expect(await byId(page, 'card-row-card-a').count()).toBe(0);
      const posC = await centerOf(byId(page, 'card-row-card-c'));
      const collapsedB = await centerOf(byId(page, 'card-row-card-b'));
      await dragMouse(page, posC, collapsedB);
      expect(await byId(page, 'card-row-card-b').getAttribute('data-drop-target')).toBe('true');
      await page.mouse.up();
      await byId(page, 'card-row-card-c').waitFor({ state: 'visible' });
      await byId(page, 'card-row-card-a').waitFor({ state: 'visible' });
      expect(await byId(page, 'card-row-card-c').getAttribute('data-level')).toBe('1');
    } finally {
      await context.close();
    }
  }, 90000);

  async function expectDragOutToTopLevel(
    page: Page,
    drag: (from: { x: number; y: number }, to: (() => Promise<{ x: number; y: number }>)) => Promise<{ finish: () => Promise<void> }>,
  ) {
    await byId(page, 'category-row-character').click();
    await byId(page, 'card-row-card-a1x').waitFor({ state: 'visible' });
    expect(await byId(page, 'card-row-card-a1').getAttribute('data-level')).toBe('1');
    expect(await byId(page, 'card-row-card-a1x').getAttribute('data-level')).toBe('2');

    const listTopBefore = (await byId(page, 'category-card-list').boundingBox())!.y;
    const from = await centerOf(byId(page, 'card-row-card-a1'));
    const session = await drag(from, async () => {
      const zone = byId(page, 'card-top-drop-zone');
      await zone.waitFor({ state: 'visible' });
      return centerOf(zone);
    });
    const zone = byId(page, 'card-top-drop-zone');
    expect(await zone.getAttribute('data-active')).toBe('true');
    expect((await zone.textContent())?.trim()).toBe('放開即可變回頂層卡片');
    // 浮蓋定位：清單不因落點區出現而位移
    expect((await byId(page, 'category-card-list').boundingBox())!.y).toBe(listTopBefore);
    await session.finish();

    expect(await byId(page, 'card-top-drop-zone').count()).toBe(0);
    expect(await byId(page, 'card-row-card-a1').getAttribute('data-level')).toBe('0');
    expect(await byId(page, 'card-row-card-a1x').getAttribute('data-level')).toBe('1');
    expect(await byId(page, 'card-row-card-a').getAttribute('data-level')).toBe('0');

    // 重整後結果仍保留（先等過本機暫存的約 0.8 秒合併寫入時間，確保已寫進裝置）
    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: 'domcontentloaded' });
    // 手機直式版面重整後可能直接停在先前選的分類卡片清單，分類列不在畫面上時不必再點
    const categoryRow = byId(page, 'category-row-character');
    await categoryRow.or(byId(page, 'card-row-card-a1')).first().waitFor({ state: 'visible' });
    if (await categoryRow.isVisible()) await categoryRow.click();
    await byId(page, 'card-row-card-a1').waitFor({ state: 'visible' });
    expect(await byId(page, 'card-row-card-a1').getAttribute('data-level')).toBe('0');
    expect(await byId(page, 'card-row-card-a1x').getAttribute('data-level')).toBe('1');
  }

  it('卡片清單（電腦滑鼠）：子卡片帶孫卡拖進頂部浮出落點區變回頂層；頂層卡不出現落點區；重整後保留', async () => {
    const { context, page } = await open(WIDE, '/p/wo172-book/cards');
    try {
      await byId(page, 'category-row-character').click();
      await byId(page, 'card-row-card-b').waitFor({ state: 'visible' });
      // 頂層卡拖曳：不顯示落點區
      const posB = await centerOf(byId(page, 'card-row-card-b'));
      await dragMouse(page, posB, await centerOf(byId(page, 'card-row-card-c')));
      expect(await byId(page, 'card-top-drop-zone').count()).toBe(0);
      // 放開前先取消拖曳，避免頂層卡 B 依原本行為被放進 C 成為子卡片
      await page.keyboard.press('Escape');
      await page.mouse.up();
      expect(await byId(page, 'card-row-card-b').getAttribute('data-level')).toBe('0');

      // 子卡片拖出但放在落點區外：取消，不誤移
      const posA1 = await centerOf(byId(page, 'card-row-card-a1'));
      await dragMouse(page, posA1, { x: posA1.x + 5, y: posA1.y + 5 });
      expect((await byId(page, 'card-top-drop-zone').textContent())?.trim()).toBe('拖到這裡變回頂層卡片');
      await page.mouse.up();
      expect(await byId(page, 'card-row-card-a1').getAttribute('data-level')).toBe('1');

      await expectDragOutToTopLevel(page, async (from, to) => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x + 10, from.y, { steps: 3 });
        const target = await to();
        await page.mouse.move(target.x, target.y, { steps: 8 });
        return { finish: () => page.mouse.up() };
      });
    } finally {
      await context.close();
    }
  }, 90000);

  it('卡片清單（手機長按 400ms）：子卡片帶孫卡拖進頂部浮出落點區變回頂層；重整後保留', async () => {
    const { context, page } = await open(PORTRAIT, '/p/wo172-book/cards', true);
    try {
      const cdp = await context.newCDPSession(page);
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
        });
      await expectDragOutToTopLevel(page, async (from, to) => {
        await touch('touchStart', from.x, from.y);
        await page.waitForTimeout(550);
        const target = await to();
        for (let i = 1; i <= 8; i += 1) {
          await touch(
            'touchMove',
            from.x + ((target.x - from.x) * i) / 8,
            from.y + ((target.y - from.y) * i) / 8,
          );
        }
        return { finish: () => touch('touchEnd', target.x, target.y) as Promise<unknown> as Promise<void> };
      });
    } finally {
      await context.close();
    }
  }, 90000);

  it('章節目錄：在幕上右鍵點「在下方新增一幕」插入正下方且同層級', async () => {
    const { context, page } = await open(WIDE, '/p/wo172-book/write');
    try {
      // 章的右鍵選單維持「在這章裡新增幕」，不出現「在下方新增一幕」
      await row(page, 'c1').click({ button: 'right' });
      const chapterMenu = byId(page, 'node-menu');
      await chapterMenu.waitFor({ state: 'visible' });
      expect(await button(chapterMenu, '在這章裡新增幕').count()).toBe(1);
      expect(await button(chapterMenu, '在下方新增一幕').count()).toBe(0);
      await page.keyboard.press('Escape');

      // 幕的右鍵選單出現「在下方新增一幕」，點下去緊接在第一幕之後
      await row(page, 's1').click({ button: 'right' });
      const sceneMenu = byId(page, 'node-menu');
      await sceneMenu.waitFor({ state: 'visible' });
      expect(await button(sceneMenu, '在下方新增一幕').count()).toBe(1);
      expect(await button(sceneMenu, '在這章裡新增幕').count()).toBe(0);
      await button(sceneMenu, '在下方新增一幕').click();

      const inlineInput = row(page, 'c1').locator('..').locator('input');
      await inlineInput.waitFor({ state: 'visible' });
      await inlineInput.fill('第一幕之二　上車');
      await inlineInput.press('Enter');

      const order = await childOrder(page, 'c1');
      expect(order).toHaveLength(3);
      expect(order[0]).toBe('s1');
      expect(order[2]).toBe('s2');
      expect(order[1]).toMatch(/^sc-/);
    } finally {
      await context.close();
    }
  }, 90000);

  it('手機整理目錄：選幕後點「更多」也出現「在下方新增一幕」並同層插入', async () => {
    const { context, page } = await open(PORTRAIT, '/p/wo172-book/write', true);
    try {
      await byId(page, 'organize-toggle').click();
      await row(page, 's1').locator('.tree-main').click();
      await button(page.locator('.organize-actions'), '更多').click();
      const menu = byId(page, 'node-menu');
      await menu.waitFor({ state: 'visible' });
      expect(await button(menu, '在下方新增一幕').count()).toBe(1);
      await button(menu, '在下方新增一幕').click();

      const dialog = byId(page, 'rename-dialog');
      await dialog.waitFor({ state: 'visible' });
      expect(await dialog.getByRole('heading', { name: '幫新幕取名', exact: true }).isVisible()).toBe(true);
      await byId(page, 'rename-title').fill('插在中間的新幕');
      await button(dialog, '開始寫').click();

      const order = await childOrder(page, 'c1');
      expect(order).toHaveLength(3);
      expect(order[0]).toBe('s1');
      expect(order[2]).toBe('s2');
    } finally {
      await context.close();
    }
  }, 90000);
});
