// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-162：多選的實際操作（真實點擊）。只用【範例】假稿。
 * 設了 WO162_SHOTS=資料夾 時，順便存畫面截圖供對照樣品圖。
 */

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const shotsDir = process.env.WO162_SHOTS ?? '';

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

const BOOK_ID = 'wo162-multi-book';
const chapter = (id, title, children) => ({
  id,
  type: 'file',
  title,
  progress: 'Draft',
  content: `【範例】${title}的正文。`,
  expanded: true,
  ...(children ? { children } : {}),
});
const SEED = [
  {
    id: BOOK_ID,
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
          chapter('c1', '第一章　末班車', [
            { id: 's1', type: 'scene', title: '第一幕　趕不上車', content: '【範例】幕一' },
            { id: 's2', type: 'scene', title: '第二幕　長椅底下', content: '【範例】幕二' },
          ]),
          chapter('c2', '第二章　剪票口'),
        ],
      },
      { id: 'v2', type: 'folder', title: '第二卷　轉乘', expanded: true, children: [chapter('c3', '第三章　月台廣播')] },
      chapter('f1', '番外　站長的日記'),
    ],
    cards: [],
  },
];
const ORIGINAL = ['v1', 'c1', 's1', 's2', 'c2', 'v2', 'c3', 'f1'];

describe('WO-162 整理目錄多選（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo162-browser-'));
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

  async function open(viewport, chapterId = '', seed = SEED) {
    const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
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
    await page.goto(`${baseUrl}/p/${BOOK_ID}/write${chapterId ? `/${chapterId}` : ''}`, {
      waitUntil: 'domcontentloaded',
    });
    return { context, page };
  }

  const byId = (page, testId) => page.locator(`[data-testid="${testId}"]`);
  const check = (page, name) => page.getByRole('checkbox', { name, exact: true });

  async function order(page) {
    const rows = await page.locator('[data-testid="chapter-tree"] [data-node-id]').all();
    return Promise.all(rows.map((row) => row.getAttribute('data-node-id')));
  }

  async function enterMulti(page) {
    await byId(page, 'organize-toggle').click();
    await byId(page, 'organize-multi').click();
    await byId(page, 'multi-dock').waitFor({ state: 'visible' });
  }

  async function atLeast(locator, width, height) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box.width).toBeGreaterThanOrEqual(width - 0.5);
    expect(box.height).toBeGreaterThanOrEqual(height - 0.5);
  }

  async function shot(page, name) {
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
  }

  it('直拿：勾選、整批移動與復原、整批刪除與復原', async () => {
    const { context, page } = await open({ width: 390, height: 844 });
    try {
      await enterMulti(page);
      expect(await byId(page, 'multi-move').isDisabled()).toBe(true);
      await atLeast(check(page, '勾選「第二章　剪票口」'), 44, 44);

      await check(page, '勾選「第一卷　出站」裡的全部章').click();
      expect(await byId(page, 'multi-hint').textContent()).toBe('已選 2 章');
      await check(page, '勾選「第一卷　出站」裡的全部章').click();
      expect(await byId(page, 'multi-hint').textContent()).toBe('點一下來勾選');

      // 點章名是勾選，不進正文
      await page.locator('[data-node-id="c1"] .tree-main').click();
      await check(page, '勾選「第二章　剪票口」').click();
      expect(new URL(page.url()).pathname).toBe(`/p/${BOOK_ID}/write`);
      await shot(page, '直拿-多選');

      await byId(page, 'multi-move').click();
      await shot(page, '直拿-移到哪裡');
      await byId(page, 'multi-move-menu')
        .locator('[data-move-section="v2"]')
        .getByRole('button', { name: '放到這卷最後面' })
        .click();
      expect(await order(page)).toEqual(['v1', 'v2', 'c3', 'c1', 's1', 's2', 'c2', 'f1']);
      expect(await byId(page, 'tree-undo').textContent()).toContain('已移動 2 章');
      expect(await byId(page, 'multi-hint').textContent()).toBe('點一下來勾選');
      await atLeast(byId(page, 'tree-undo-btn'), 72, 44);
      await byId(page, 'tree-undo-btn').click();
      expect(await order(page)).toEqual(ORIGINAL);

      await check(page, '勾選「第一章　末班車」').click();
      await check(page, '勾選「第二章　剪票口」').click();
      await byId(page, 'multi-delete').click();
      const confirm = byId(page, 'multi-delete-confirm');
      expect(await confirm.locator('h2').textContent()).toBe('刪除這 2 章？');
      await shot(page, '直拿-刪除確認');
      await byId(page, 'multi-delete-no').click();
      expect(await order(page)).toEqual(ORIGINAL);

      await byId(page, 'multi-delete').click();
      await byId(page, 'multi-delete-yes').click();
      expect(await order(page)).toEqual(['v1', 'v2', 'c3', 'f1']);
      expect(await byId(page, 'tree-undo').textContent()).toContain('已刪除 2 章');
      await byId(page, 'find-deleted').waitFor({ state: 'visible' });
      await shot(page, '直拿-刪除後');
      await byId(page, 'tree-undo-btn').click();
      await byId(page, 'find-deleted').waitFor({ state: 'detached' });
      expect(await order(page)).toEqual(ORIGINAL);

      await byId(page, 'multi-end').click();
      await byId(page, 'organize-multi').waitFor({ state: 'visible' });
      expect(await page.getByRole('checkbox').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 120000);

  it('直拿：幕層勾章等於勾全部幕，沒有幕的章寫「沒有幕」，完成會清掉多選', async () => {
    const { context, page } = await open({ width: 390, height: 844 });
    try {
      await enterMulti(page);
      await byId(page, 'multi-level-幕').click();
      await check(page, '勾選「第一章　末班車」裡的全部幕').click();
      expect(await byId(page, 'multi-hint').textContent()).toBe('已選 2 幕');
      expect(await page.locator('[data-node-id="c2"]').textContent()).toContain('沒有幕');
      await shot(page, '直拿-幕層');
      await byId(page, 'multi-level-章').click();
      expect(await byId(page, 'multi-hint').textContent()).toBe('點一下來勾選');
      await byId(page, 'organize-done').click();
      await byId(page, 'organize-toggle').click();
      await byId(page, 'organize-multi').waitFor({ state: 'visible' });
      expect(await page.getByRole('checkbox').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 120000);

  /** 五顆鈕同一列、由左到右不重疊、都在整理列裡面、都至少 44×44。 */
  async function expectOneRow(page) {
    const dock = await byId(page, 'multi-dock').boundingBox();
    const ids = ['multi-level-章', 'multi-level-幕', 'multi-move', 'multi-delete', 'multi-end'];
    const boxes = [];
    for (const id of ids) {
      await atLeast(byId(page, id), 44, 44);
      boxes.push(await byId(page, id).boundingBox());
    }
    const center = (box) => box.y + box.height / 2;
    boxes.forEach((box, index) => {
      expect(Math.abs(center(box) - center(boxes[0])), ids[index]).toBeLessThan(4);
      expect(box.x, ids[index]).toBeGreaterThanOrEqual(dock.x - 0.5);
      expect(box.x + box.width, ids[index]).toBeLessThanOrEqual(dock.x + dock.width + 0.5);
      if (index > 0) expect(box.x, ids[index]).toBeGreaterThanOrEqual(boxes[index - 1].x + boxes[index - 1].width - 0.5);
    });
    // 三顆動作鈕等寬
    expect(Math.abs(boxes[2].width - boxes[3].width)).toBeLessThan(1);
    expect(Math.abs(boxes[2].width - boxes[4].width)).toBeLessThan(1);
    return { dock, boxes };
  }

  const treePane = (page) => page.locator('[data-testid="chapter-tree"] > .scroll-pane');

  async function layoutBoxes(page) {
    return {
      dock: await byId(page, 'multi-dock').boundingBox(),
      pane: await treePane(page).boundingBox(),
    };
  }

  /** 提示列浮在目錄最下面：目錄和整理列的位置、高度都跟出現前一樣。 */
  async function expectFloatingUndo(page, before) {
    const after = await layoutBoxes(page);
    expect(Math.abs(after.pane.height - before.pane.height)).toBeLessThan(1);
    expect(Math.abs(after.dock.y - before.dock.y)).toBeLessThan(1);
    const bar = await byId(page, 'tree-undo').boundingBox();
    const paneBottom = after.pane.y + after.pane.height;
    expect(bar.y).toBeGreaterThanOrEqual(after.pane.y);
    expect(bar.y).toBeLessThan(paneBottom);
    expect(bar.y + bar.height).toBeLessThanOrEqual(paneBottom + 0.5);
    // 貼著目錄最下緣（提示列自己的下方外距是 8）
    expect(paneBottom - (bar.y + bar.height)).toBeLessThanOrEqual(9);
    await atLeast(byId(page, 'tree-undo-btn'), 72, 44);
  }

  for (const [label, viewport] of [
    ['直拿', { width: 390, height: 844 }],
    ['橫拿', { width: 844, height: 390 }],
  ]) {
    it(`${label}：移動後和刪除後的復原提示列都浮在目錄最下面`, async () => {
      const { context, page } = await open(viewport);
      try {
        await enterMulti(page);
        await check(page, '勾選「第二章　剪票口」').click();
        const before = await layoutBoxes(page);
        await byId(page, 'multi-move').click();
        await byId(page, 'multi-move-menu')
          .locator('[data-move-section="v2"]')
          .getByRole('button', { name: '放到這卷最後面' })
          .click();
        await expectFloatingUndo(page, before);
        await shot(page, `${label}-移動後`);
        await byId(page, 'tree-undo-btn').click();

        await check(page, '勾選「第二章　剪票口」').click();
        await byId(page, 'multi-delete').click();
        await byId(page, 'multi-delete-yes').click();
        await expectFloatingUndo(page, before);
        await shot(page, `${label}-刪除後提示列`);
      } finally {
        await context.close();
      }
    }, 120000);
  }

  it('手機橫拿目錄頁：併成一列，目錄佔滿、切換寬 300、三顆動作鈕等寬', async () => {
    const { context, page } = await open({ width: 844, height: 390 });
    try {
      await enterMulti(page);
      await expectOneRow(page);
      const levels = await page.locator('.multi-levels').boundingBox();
      expect(Math.abs(levels.width - 300)).toBeLessThan(1);
      const move = await byId(page, 'multi-move').boundingBox();
      const remove = await byId(page, 'multi-delete').boundingBox();
      const end = await byId(page, 'multi-end').boundingBox();
      expect(Math.abs(move.width - remove.width)).toBeLessThan(1);
      expect(Math.abs(move.width - end.width)).toBeLessThan(1);
      await check(page, '勾選「第二章　剪票口」').click();
      await shot(page, '橫拿-多選');
    } finally {
      await context.close();
    }
  }, 120000);

  const NO_SCENE_SEED = [{ ...SEED[0], nodes: [chapter('c1', '第一章　末班車'), chapter('c2', '第二章　剪票口')] }];

  for (const [label, viewport, seed] of [
    ['844 寬', { width: 844, height: 390 }, SEED],
    ['667 寬', { width: 667, height: 375 }, SEED],
    ['667 寬、整本沒有幕', { width: 667, height: 375 }, NO_SCENE_SEED],
  ]) {
    it(`手機橫拿開著某一章（${label}）：目錄抽屜裡也併成一列`, async () => {
      const { context, page } = await open(viewport, 'c1', seed);
      try {
        await byId(page, 'toggle-tree-floating').click();
        await enterMulti(page);
        const { dock, boxes } = await expectOneRow(page);
        // 把實際尺寸印出來，供交接文件填寫
        console.info(`抽屜 ${label}：整理列 ${dock.width}，各鈕寬 ${boxes.map((box) => box.width).join('、')}`);
        await shot(page, `橫拿-抽屜-${label}`);
      } finally {
        await context.close();
      }
    }, 120000);
  }

  it('直拿：從大綱的整理目錄也能多選，完成後回大綱', async () => {
    const { context, page } = await open({ width: 390, height: 844 });
    try {
      await byId(page, 'tree-tab-outline').click();
      await byId(page, 'outline-organize').click();
      await byId(page, 'organize-multi').click();
      await check(page, '勾選「第二章　剪票口」').click();
      expect(await byId(page, 'multi-hint').textContent()).toBe('已選 1 章');
      await byId(page, 'organize-done').click();
      await byId(page, 'outline-scroll').waitFor({ state: 'visible' });
      await byId(page, 'outline-organize').click();
      await byId(page, 'organize-multi').waitFor({ state: 'visible' });
      expect(await page.getByRole('checkbox').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 120000);

  /** 結束整理後點開某一章，確認正文框的字。 */
  async function expectChapterText(page, id, text) {
    await page.locator(`[data-node-id="${id}"] .tree-main`).click();
    await page.waitForURL(`**/p/${BOOK_ID}/write/${id}`);
    await expect.poll(() => byId(page, 'writing-input').inputValue()).toBe(text);
  }

  const todayWords = (page) => byId(page, 'daily-progress').getAttribute('aria-valuenow');
  const MORE = '字'.repeat(20);

  it('寬版：移動後在別章打字，馬上按復原，字還在、今日字數有算', async () => {
    const { context, page } = await open({ width: 1280, height: 800 }, 'c3');
    try {
      await enterMulti(page);
      await check(page, '勾選「第二章　剪票口」').click();
      await byId(page, 'multi-move').click();
      await byId(page, 'multi-move-menu')
        .locator('[data-move-section="v2"]')
        .getByRole('button', { name: '放到這卷最後面' })
        .click();
      expect(await order(page)).toEqual(['v1', 'c1', 's1', 's2', 'v2', 'c3', 'c2', 'f1']);
      expect(await todayWords(page)).toBe('0');
      const typed = `${SEED[0].nodes[1].children[0].content}${MORE}`;
      // 停筆不到 600 毫秒就按復原
      await byId(page, 'writing-input').fill(typed);
      await byId(page, 'tree-undo-btn').click();
      expect(await order(page)).toEqual(ORIGINAL);
      expect(await byId(page, 'writing-input').inputValue()).toBe(typed);
      await expect.poll(() => todayWords(page)).toBe('20');
      await byId(page, 'organize-done').click();
      await expectChapterText(page, 'c1', '【範例】第一章　末班車的正文。');
      await expectChapterText(page, 'c3', typed);
    } finally {
      await context.close();
    }
  }, 120000);

  it('寬版：剛打還沒送出的字，刪除後跟著進最近刪除', async () => {
    const { context, page } = await open({ width: 1280, height: 800 }, 'c1');
    try {
      await enterMulti(page);
      await check(page, '勾選「第一章　末班車」').click();
      const typed = `${SEED[0].nodes[0].children[0].content}${MORE}`;
      await byId(page, 'writing-input').fill(typed);
      await byId(page, 'multi-delete').click();
      await byId(page, 'multi-delete-yes').click();
      await page.waitForURL(`**/p/${BOOK_ID}/write/c2`);
      await expect.poll(() => todayWords(page)).toBe('20');
      // 不按提示列的復原，走「最近刪除的章幕」，看到的就是紀錄裡存的內容
      await byId(page, 'find-deleted').click();
      await byId(page, 'deleted-sheet').getByRole('button', { name: '放回原位置' }).click();
      await byId(page, 'organize-done').click();
      await expectChapterText(page, 'c1', typed);
    } finally {
      await context.close();
    }
  }, 120000);

  it('寬版：刪掉正在看的章，跳到沒被刪的鄰近章', async () => {
    const { context, page } = await open({ width: 1280, height: 800 }, 'c1');
    try {
      await enterMulti(page);
      await check(page, '勾選「第一章　末班車」').click();
      await check(page, '勾選「第二章　剪票口」').click();
      await byId(page, 'multi-delete').click();
      await byId(page, 'multi-delete-yes').click();
      await page.waitForURL(`**/p/${BOOK_ID}/write/c3`);
      await shot(page, '寬版-刪除後');
    } finally {
      await context.close();
    }
  }, 120000);

  it('寬版：整批刪除後在別章打字，馬上按復原，今日字數有算', async () => {
    const { context, page } = await open({ width: 1280, height: 800 }, 'c3');
    try {
      await enterMulti(page);
      await page.locator('[data-node-id="c2"] .tree-main').click();
      await byId(page, 'multi-delete').click();
      await byId(page, 'multi-delete-yes').click();
      expect(await todayWords(page)).toBe('0');
      const typed = `${SEED[0].nodes[1].children[0].content}${MORE}`;
      await byId(page, 'writing-input').fill(typed);
      await byId(page, 'tree-undo-btn').click();
      expect(await order(page)).toEqual(ORIGINAL);
      expect(await byId(page, 'writing-input').inputValue()).toBe(typed);
      await expect.poll(() => todayWords(page)).toBe('20');
    } finally {
      await context.close();
    }
  }, 120000);

  it('寬版：打完字立刻按刪除，確認視窗的字數有算進剛打的字', async () => {
    const { context, page } = await open({ width: 1280, height: 800 }, 'c1');
    try {
      await enterMulti(page);
      await page.locator('[data-node-id="c1"] .tree-main').click();
      const words = async () => {
        const text = await byId(page, 'multi-delete-confirm').locator('p').first().textContent();
        return Number(/共 ([\d,]+) 字/.exec(text)[1].replace(/,/g, ''));
      };
      await byId(page, 'multi-delete').click();
      const before = await words();
      await byId(page, 'multi-delete-no').click();
      await byId(page, 'writing-input').fill(`${SEED[0].nodes[0].children[0].content}${MORE}`);
      await byId(page, 'multi-delete').click();
      expect(await words()).toBe(before + 20);
    } finally {
      await context.close();
    }
  }, 120000);

  it('浮在正文上的目錄：刪掉正在看的章後目錄不收起，直接按得到復原', async () => {
    const { context, page } = await open({ width: 1024, height: 768 }, 'c1');
    try {
      await byId(page, 'toggle-tree-topbar').click();
      await page.locator('html[data-panel-overlay="left"]').waitFor({ state: 'attached' });
      await enterMulti(page);
      await page.locator('[data-node-id="c1"] .tree-main').click();
      await byId(page, 'multi-delete').click();
      await byId(page, 'multi-delete-yes').click();
      await page.waitForURL(`**/p/${BOOK_ID}/write/c2`);
      await byId(page, 'writing-input').waitFor({ state: 'visible' });
      expect(await byId(page, 'tree-undo-btn').isVisible()).toBe(true);
      await byId(page, 'tree-undo-btn').click();
      expect(await order(page)).toEqual(ORIGINAL);
    } finally {
      await context.close();
    }
  }, 120000);
});
