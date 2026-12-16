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

const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };

const chapter = (id: string, title: string, children?: readonly object[]) => ({
  id,
  type: 'file',
  title,
  progress: 'Draft',
  content: `【範例】${title}的正文。`,
  expanded: true,
  ...(children ? { children } : {}),
});
const volume = (id: string, title: string, children: readonly ReturnType<typeof chapter>[]) => ({
  id,
  type: 'folder',
  title,
  expanded: true,
  children,
});
const book = (id: string, nodes: readonly object[], extra = {}) => ({
  id,
  title: '【範例】月台上的狐狸',
  updatedLabel: '剛剛',
  bookGoal: 50000,
  shape: 'novel',
  nodes,
  cards: [],
  ...extra,
});
const card = (id: string, category: string, title: string, parent: string | null = null) => ({
  id,
  parent_id: parent,
  category,
  title,
  content: '【範例】卡片內容',
  color: '#3C3F41',
  is_collapsed: 0,
  sort_order: 0,
});

const c1 = chapter('c1', '第一章　末班車', [
  { id: 's1', type: 'scene', title: '第一幕　趕不上車', content: '【範例】幕一' },
]);
const c2 = chapter('c2', '第二章　剪票口');
const c3 = chapter('c3', '第三章　月台廣播');
const SEED = [
  book('d04-long', [
    volume('v1', '第一卷　出站', [c1, c2]),
    volume('v2', '第二卷　轉乘', [c3]),
  ]),
  book('d04-cards', [chapter('k1', '第一章')], {
    cards: [
      card('hero', 'character', '【範例】林夏'),
      card('pet', 'character', '【範例】林夏的貓', 'hero'),
    ],
  }),
];

const writePath = '/p/d04-long/write';
const byId = (page: Page, testId: string) => page.getByTestId(testId);
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const row = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);

async function childOrder(page: Page, id: string) {
  const rows = await row(page, id).locator('..').locator(':scope > ul.tree-list > li > [data-node-id]').all();
  return Promise.all(rows.map((item) => item.getAttribute('data-node-id')));
}

describe('D-04 補 WO-166 操作結果（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'd04-browser-'));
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
    if (outDir) rmSync(outDir, { recursive: true });
  });

  async function open(viewport: typeof PORTRAIT, route: string) {
    if (!browser) throw new Error('測試瀏覽器尚未啟動');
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
    try {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
      return { context, page };
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  it('改分類後，目標分類只有一張頂層母卡，展開可見子卡', async () => {
    const { context, page } = await open(PORTRAIT, '/p/d04-cards/cards');
    try {
      await byId(page, 'category-row-character').click();
      await byId(page, 'card-select-hero').click();
      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-move-btn').click();
      await byId(page, 'quick-idea-move-to-world').click();
      await byId(page, 'category-cards-empty').waitFor({ state: 'visible' });
      expect(await byId(page, 'card-row-hero').count()).toBe(0);

      await button(page, '返回分類清單').click();
      await byId(page, 'category-row-world').click();
      const parent = byId(page, 'card-row-hero');
      await parent.waitFor({ state: 'visible' });
      expect(await parent.count()).toBe(1);
      expect(await parent.getAttribute('data-level')).toBe('0');

      const toggle = byId(page, 'card-toggle-hero');
      const child = byId(page, 'card-row-pet');
      // 先收合再展開，確認子卡是這張母卡的下一層。
      await toggle.click();
      expect(await child.count()).toBe(0);
      await toggle.click();
      await child.waitFor({ state: 'visible' });
      expect(await child.getAttribute('data-level')).toBe('1');
      expect(await parent.count()).toBe(1);
    } finally {
      await context.close();
    }
  }, 90000);

  it('移到別卷後保留章、幕與正文，十秒內復原到原位置', async () => {
    const { context, page } = await open(PORTRAIT, writePath);
    try {
      const input = byId(page, 'writing-input');
      await row(page, 'c1').locator('.tree-main').click();
      await page.waitForURL(`**${writePath}/c1`);
      expect(await input.inputValue()).toBe(c1.content);
      await byId(page, 'thumb-tree-button').click();
      await page.waitForURL(`**${writePath}`);

      await button(page, `${c1.title}的更多操作`).click();
      await button(byId(page, 'node-menu'), '移到別卷…').click();
      const started = Date.now();
      await button(byId(page, 'volume-menu'), '第二卷　轉乘').click();
      expect(await childOrder(page, 'v1')).toEqual(['c2']);
      expect(await childOrder(page, 'v2')).toEqual(['c3', 'c1']);
      expect(await childOrder(page, 'c1')).toEqual(['s1']);

      await row(page, 'c1').locator('.tree-main').click();
      await page.waitForURL(`**${writePath}/c1`);
      expect(await input.inputValue()).toBe(c1.content);
      await byId(page, 'thumb-tree-button').click();
      await page.waitForURL(`**${writePath}`);
      await byId(page, 'tree-undo-btn').click({ timeout: 10000 });
      expect(Date.now() - started).toBeLessThan(10000);
      expect(await childOrder(page, 'v1')).toEqual(['c1', 'c2']);
      expect(await childOrder(page, 'v2')).toEqual(['c3']);
      expect(await childOrder(page, 'c1')).toEqual(['s1']);
    } finally {
      await context.close();
    }
  }, 90000);

  it('直放在原有正文末尾打字，跨卷來回換章後保留完整正文', async () => {
    const { context, page } = await open(PORTRAIT, `${writePath}/c2`);
    try {
      const input = byId(page, 'writing-input');
      const appended = ' 車門關了。';
      await input.press('End');
      await page.keyboard.insertText(appended);
      await page.getByRole('heading', { name: c2.title, exact: true }).click();
      await byId(page, 'thumb-next-button').click();
      await page.waitForURL(`**${writePath}/c3`);
      await expect.poll(() => input.inputValue()).toBe(c3.content);
      await byId(page, 'thumb-prev-button').click();
      await page.waitForURL(`**${writePath}/c2`);
      await expect.poll(() => input.inputValue()).toBe(c2.content + appended);
    } finally {
      await context.close();
    }
  }, 90000);

  it('橫放可以用底部的下一章與上一章跨卷來回', async () => {
    const { context, page } = await open(LANDSCAPE, `${writePath}/c2`);
    try {
      const input = byId(page, 'writing-input');
      await byId(page, 'chapter-next').click();
      await page.waitForURL(`**${writePath}/c3`);
      await expect.poll(() => input.inputValue()).toBe(c3.content);
      await byId(page, 'chapter-prev').click();
      await page.waitForURL(`**${writePath}/c2`);
      await expect.poll(() => input.inputValue()).toBe(c2.content);
    } finally {
      await context.close();
    }
  }, 90000);

  it('橫放點「＋ 新增卷」會開啟新卷的命名視窗', async () => {
    const { context, page } = await open(LANDSCAPE, writePath);
    try {
      await button(page, '＋ 新增卷').click();
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: '改名', exact: true }) });
      await dialog.waitFor({ state: 'visible' });
      expect(await dialog.getByTestId('rename-title').inputValue()).toBe('新卷');
    } finally {
      await context.close();
    }
  }, 90000);

  for (const [label, viewport] of [['直放', PORTRAIT], ['橫放', LANDSCAPE]] as const) {
    it(`${label}的空角色分類只有頁首一顆「新增卡片」`, async () => {
      const { context, page } = await open(viewport, '/p/d04-long/cards');
      try {
        await byId(page, 'category-row-character').click();
        await byId(page, 'category-cards-empty').waitFor({ state: 'visible' });
        const add = button(page, '新增卡片');
        await add.waitFor({ state: 'visible' });
        expect(await add.count()).toBe(1);
        const headerAdd = button(page.locator('header'), '新增卡片');
        expect(await headerAdd.getAttribute('data-testid')).toBe('add-card-btn');
      } finally {
        await context.close();
      }
    }, 90000);
  }
});
