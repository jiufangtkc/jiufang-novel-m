// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';
import { CONFIRM_DELETE_BUTTON } from '../copy/cardEditCopy';
import { FORMAT_MENU_ITEM } from '../copy/userFacing';

/**
 * WO-167 第一段：⋯ 選單、「留一版」、找回總頁、目錄兩個捷徑（真實點擊）。
 * 只用【範例】假稿。設了 WO167_SHOTS=資料夾 時順便存畫面截圖。
 */

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const shotsDir = process.env.WO167_SHOTS ?? '';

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
const BOOK = 'wo167-book';

const chapter = (id, title) => ({
  id,
  type: 'file',
  title,
  progress: 'Draft',
  content: `【範例】${title}的正文。`,
  expanded: true,
});

const SEED = [
  {
    id: BOOK,
    title: '【範例】月台上的狐狸',
    updatedLabel: '剛剛',
    bookGoal: 50000,
    shape: 'novel',
    nodes: [chapter('c1', '第一章　末班車'), chapter('c2', '第二章　剪票口')],
    cards: [
      {
        id: 'wo167-hero',
        parent_id: null,
        category: 'character',
        title: '【範例】林夏',
        content: '【範例】卡片內容',
        color: '#3C3F41',
        is_collapsed: 0,
        sort_order: 0,
      },
      {
        id: 'wo167-kid',
        parent_id: 'wo167-hero',
        category: 'character',
        title: '【範例】林夏的子卡',
        content: '【範例】子卡內容',
        color: '#3C3F41',
        is_collapsed: 0,
        sort_order: 0,
      },
      {
        id: 'wo167-next',
        parent_id: null,
        category: 'character',
        title: '【範例】沈冬',
        content: '【範例】另一張卡',
        color: '#3C3F41',
        is_collapsed: 0,
        sort_order: 1,
      },
    ],
    trashItems: [
      {
        itemId: 'wo167-trash',
        chapterId: 'c1',
        chapterTitleSnapshot: '第一章　末班車',
        content: '【範例】刪掉的一段描寫。',
        wordCount: 11,
        beforeAnchor: '',
        afterAnchor: '',
        reason: '',
        deletedAtMs: 1765400000000,
        sortOrder: 1,
      },
    ],
  },
];

describe('WO-167 找回（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo167-browser-'));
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
  async function shot(page, name) {
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
  }
  async function expectInside(locator, viewport) {
    await locator.waitFor({ state: 'visible' });
    const box = await locator.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  }
  /** 手機直拿：在目錄刪掉第二章（會留下一筆最近刪除和一份自動舊版）。 */
  async function deleteSecondChapter(page) {
    // 驗收修正：手機目錄的「⋮」只在該列被選取時才出現。先開第二章再回目錄，讓第二章那一列被選取（與 WO-166 測試同做法）。
    await page.locator('[data-node-id="c2"] .tree-main').click();
    await page.waitForURL(`**/p/${BOOK}/write/c2`);
    await byId(page, 'thumb-tree-button').click();
    await page.waitForURL(`**/p/${BOOK}/write`);
    await button(page, '第二章　剪票口的更多操作').click();
    await byId(page, 'node-menu').locator('.menu-item.danger').click();
    await button(byId(page, 'delete-confirm'), CONFIRM_DELETE_BUTTON).click();
    await byId(page, 'find-deleted').waitFor({ state: 'visible' });
  }

  it('⋯ 選單順序、「找回」不掛數字；「留一版」游標在備註欄，空白備註可存', async () => {
    const { context, page } = await open(PORTRAIT, `/p/${BOOK}/write/c1`);
    try {
      await byId(page, 'format-more-topbar').click();
      const items = await byId(page, 'format-menu').getByRole('menuitem').allTextContents();
      expect(items.slice(0, 4)).toEqual([FORMAT_MENU_ITEM, '記靈感', '留一版', '找回']);
      expect(items).toHaveLength(5);
      expect(items.join()).not.toContain('我自己留的版本');
      expect(items.join()).not.toContain('刪稿暫存區');
      await shot(page, '直放-寫作頁選單-390x844');

      await byId(page, 'format-menu-keep-version').click();
      const note = byId(page, 'version-note-input');
      await page.locator('[data-testid="version-note-input"]:focus').waitFor();
      expect(await note.getAttribute('placeholder')).toBe('例如：交給編輯前、改結局前');
      await shot(page, '直放-留一版-390x844');
      await byId(page, 'version-save-btn').click();
      await byId(page, 'version-sheet-status').getByText('版本已儲存').waitFor();
      expect(await byId(page, 'version-list').locator('li').count()).toBe(1);

      // 九方 2026-12-11 13:13 定：預覽裡「修改舊版備註」那一欄的淡色提示維持舊句。
      await byId(page, 'version-list').locator('.version-item-preview-label').first().click();
      const editNote = byId(page, 'version-edit-note-input');
      await editNote.waitFor({ state: 'visible' });
      expect(await editNote.getAttribute('placeholder')).toBe('例如「改稿前」');
      await shot(page, '直放-預覽-修改備註欄-390x844');
      await button(page, '返回').click();
      await editNote.waitFor({ state: 'detached' });

      await byId(page, 'recover-back').click();
      expect(await byId(page, 'recover-tab-versions').getAttribute('aria-selected')).toBe('true');
      expect(await byId(page, 'recover-row-manual').textContent()).toBe('我自己留的版本1');
      expect(await byId(page, 'recover-row-auto').textContent()).toBe('自動留的舊版0');
      await shot(page, '直放-總頁-舊版本-390x844');
    } finally {
      await context.close();
    }
  }, 90000);

  it('⋯「找回」：預設「刪掉的東西」三列有筆數；進清單可返回、可關閉', async () => {
    const { context, page } = await open(PORTRAIT, `/p/${BOOK}/write/c1`);
    try {
      await byId(page, 'format-more-topbar').click();
      await byId(page, 'format-menu-recover-open').click();
      expect(await byId(page, 'recover-tab-deleted').getAttribute('aria-selected')).toBe('true');
      expect(await byId(page, 'recover-row-trash').textContent()).toBe('刪稿暫存區1');
      expect(await byId(page, 'recover-row-chapters').textContent()).toBe('最近刪除的章幕0');
      expect(await byId(page, 'recover-row-cards').textContent()).toBe('最近刪除的卡片0');
      await shot(page, '直放-從選單進-總頁-刪掉的東西-390x844');

      await byId(page, 'recover-row-trash').click();
      await byId(page, 'trash-sheet').waitFor({ state: 'visible' });
      expect(await byId(page, 'editor').getAttribute('data-trash-open')).toBe('true');
      await byId(page, 'recover-back').click();
      await byId(page, 'recover-row-trash').click();
      await byId(page, 'trash-close').click();
      await byId(page, 'trash-sheet').waitFor({ state: 'detached' });
      expect(await byId(page, 'recover-sheet').count()).toBe(0);
      expect(await byId(page, 'editor').getAttribute('data-trash-open')).toBeNull();
    } finally {
      await context.close();
    }
  }, 90000);

  it('目錄兩個捷徑：直接停在清單；沒有目前章不出現「舊版本」；放回章與還原舊版照常', async () => {
    const { context, page } = await open(PORTRAIT, `/p/${BOOK}/write`);
    try {
      await deleteSecondChapter(page);
      await byId(page, 'find-deleted').click();
      await byId(page, 'deleted-sheet').waitFor({ state: 'visible' });
      await shot(page, '直放-目錄捷徑-最近刪除的章幕-390x844');
      await byId(page, 'recover-back').click();
      expect(await byId(page, 'recover-tab-versions').count()).toBe(0);
      expect(await byId(page, 'recover-row-trash').count()).toBe(0);
      expect(await byId(page, 'recover-row-chapters').textContent()).toBe('最近刪除的章幕1');
      await byId(page, 'recover-row-chapters').click();
      await button(byId(page, 'deleted-sheet'), '放回原位置').click();
      await byId(page, 'deleted-sheet').waitFor({ state: 'detached' });

      await button(page, '第二章　剪票口的更多操作').click();
      await button(byId(page, 'node-menu'), '自動留的舊版').click();
      await byId(page, 'version-sheet').waitFor({ state: 'visible' });
      expect(await byId(page, 'version-sheet').locator('.version-row').count()).toBe(1);
      await shot(page, '直放-目錄捷徑-自動留的舊版-390x844');
      await byId(page, 'recover-back').click();
      expect(await byId(page, 'recover-tab-versions').getAttribute('aria-selected')).toBe('true');
      expect(await byId(page, 'recover-row-manual').count()).toBe(0);
      await byId(page, 'recover-row-auto').click();
      await button(byId(page, 'version-sheet'), '預覽').click();
      await byId(page, 'version-preview').locator('.button.primary').click();
      await byId(page, 'version-preview').waitFor({ state: 'detached' });
      expect(await byId(page, 'version-sheet').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  it('正文開著時從「找回」還原自動舊版：畫面換成舊內容，離開再回來還在', async () => {
    const { context, page } = await open(PORTRAIT, `/p/${BOOK}/write`);
    try {
      await deleteSecondChapter(page);
      await byId(page, 'find-deleted').click();
      await button(byId(page, 'deleted-sheet'), '放回原位置').click();
      await byId(page, 'deleted-sheet').waitFor({ state: 'detached' });
      await page.locator('[data-node-id="c2"] .tree-main').click();
      await page.waitForURL(`**/p/${BOOK}/write/c2`);

      const original = '【範例】第二章　剪票口的正文。';
      await byId(page, 'writing-input').fill('【範例】後來改掉的內容');
      await byId(page, 'writing-input').blur();
      await byId(page, 'format-more-topbar').click();
      await byId(page, 'format-menu-recover-open').click();
      await byId(page, 'recover-tab-versions').click();
      await byId(page, 'recover-row-auto').click();
      await button(byId(page, 'version-sheet'), '預覽').click();
      await byId(page, 'version-preview').locator('.button.primary').click();
      await byId(page, 'version-sheet').waitFor({ state: 'detached' });
      await expect.poll(() => byId(page, 'writing-input').inputValue()).toBe(original);

      await byId(page, 'thumb-tree-button').click();
      await page.waitForURL(`**/p/${BOOK}/write`);
      await page.locator('[data-node-id="c2"] .tree-main').click();
      await expect.poll(() => byId(page, 'writing-input').inputValue()).toBe(original);
    } finally {
      await context.close();
    }
  }, 90000);

  it('總頁的「最近刪除的卡片」可以放回原位置', async () => {
    const { context, page } = await open(PORTRAIT, `/p/${BOOK}/cards`);
    try {
      await byId(page, 'category-row-character').click();
      await byId(page, 'card-select-wo167-hero').click();
      await page.locator('.card-editor-thumb-more-btn:visible, .card-editor-more-btn:visible').last().click();
      await byId(page, 'card-menu-delete-btn').click();
      await byId(page, 'confirm-delete-card-btn').click();
      await byId(page, 'card-undo-toast').waitFor({ state: 'visible' });

      await page.goto(`${baseUrl}/p/${BOOK}/write/c1`, { waitUntil: 'domcontentloaded' });
      await byId(page, 'format-more-topbar').click();
      await byId(page, 'format-menu-recover-open').click();
      expect(await byId(page, 'recover-row-cards').textContent()).toBe('最近刪除的卡片1');
      await byId(page, 'recover-row-cards').click();
      await shot(page, '直放-卡片清單-390x844');
      await page.locator('[data-testid^="restore-card-btn-"]').click();
      await byId(page, 'deleted-cards-empty').waitFor({ state: 'visible' });
      await page.locator('.toast').first().waitFor({ state: 'visible' });

      // 回卡片頁核對：母卡、子卡、原本的順序都回來了。
      await page.goto(`${baseUrl}/p/${BOOK}/cards`, { waitUntil: 'domcontentloaded' });
      // 前面已進過「人物」分類，卡片頁會記住位置、直接停在該分類的卡片清單，不會再出現分類列。
      await byId(page, 'card-select-wo167-hero').waitFor({ state: 'visible' });
      const cardRows = page.locator('[data-testid^="card-select-"]');
      const ids = [];
      for (let i = 0; i < (await cardRows.count()); i += 1) ids.push(await cardRows.nth(i).getAttribute('data-testid'));
      expect(ids).toEqual(['card-select-wo167-hero', 'card-select-wo167-kid', 'card-select-wo167-next']);
      // 子卡確實掛在母卡底下（縮一層），下一張維持同層。
      expect(await byId(page, 'card-row-wo167-hero').getAttribute('data-level')).toBe('0');
      expect(await byId(page, 'card-row-wo167-kid').getAttribute('data-level')).toBe('1');
      expect(await byId(page, 'card-row-wo167-next').getAttribute('data-level')).toBe('0');
    } finally {
      await context.close();
    }
  }, 90000);

  it('D-01：丟掉後按「‹ 找回」再進同一張清單，10 秒內的復原還在、按下去那筆回來', async () => {
    const { context, page } = await open(PORTRAIT, `/p/${BOOK}/write/c1`);
    try {
      // 刪稿暫存區
      await byId(page, 'format-more-topbar').click();
      await byId(page, 'format-menu-recover-open').click();
      await byId(page, 'recover-row-trash').click();
      await byId(page, 'trash-item-wo167-trash').click();
      await byId(page, 'trash-discard').click();
      await byId(page, 'trash-discard-confirm').click();
      await byId(page, 'trash-undo-bar').waitFor({ state: 'visible' });
      await byId(page, 'recover-back').click();
      // 回到總頁：「復原」要在總頁上看得到、按得到（清單沒開）。
      await byId(page, 'recover-sheet').locator('[data-testid="trash-undo-btn"]').waitFor({ state: 'visible' });
      expect(await byId(page, 'trash-sheet').count()).toBe(0);
      await byId(page, 'trash-undo-btn').click();
      await byId(page, 'recover-row-trash').click();
      await byId(page, 'trash-item-wo167-trash').waitFor({ state: 'visible' });
      await byId(page, 'trash-close').click();
      await byId(page, 'recover-sheet').waitFor({ state: 'detached' });

      // 我自己留的版本：先留一版，再丟掉
      await byId(page, 'format-more-topbar').click();
      await byId(page, 'format-menu-keep-version').click();
      await byId(page, 'version-save-btn').click();
      await byId(page, 'version-sheet-status').getByText('版本已儲存').waitFor();
      await byId(page, 'version-list').locator('.version-item-preview-label').first().click();
      await byId(page, 'version-discard-btn').click();
      await byId(page, 'version-discard-confirm').click();
      await byId(page, 'version-discard-undo-btn').waitFor({ state: 'visible' });
      await byId(page, 'recover-back').click();
      await byId(page, 'recover-sheet').locator('[data-testid="version-discard-undo-btn"]').waitFor({ state: 'visible' });
      expect(await byId(page, 'version-sheet').count()).toBe(0);
      await byId(page, 'version-discard-undo-btn').click();
      await byId(page, 'recover-row-manual').click();
      await byId(page, 'version-list').waitFor({ state: 'visible' });
      expect(await byId(page, 'version-list').locator('li').count()).toBe(1);
    } finally {
      await context.close();
    }
  }, 90000);

  it('D-01：停在總頁，倒數照原本的 10 秒算，時間到「復原」就消失', async () => {
    const { context, page } = await open(PORTRAIT, `/p/${BOOK}/write/c1`);
    try {
      await byId(page, 'format-more-topbar').click();
      await byId(page, 'format-menu-recover-open').click();
      await byId(page, 'recover-row-trash').click();
      await byId(page, 'trash-item-wo167-trash').click();
      await byId(page, 'trash-discard').click();
      await byId(page, 'trash-discard-confirm').click();
      const discardedAt = Date.now();
      await byId(page, 'trash-undo-bar').waitFor({ state: 'visible' });
      await byId(page, 'recover-back').click();
      const hubUndo = byId(page, 'recover-sheet').locator('[data-testid="trash-undo-btn"]');
      await hubUndo.waitFor({ state: 'visible' });
      await hubUndo.waitFor({ state: 'detached', timeout: 15000 });
      const elapsed = Date.now() - discardedAt;
      expect(elapsed).toBeGreaterThanOrEqual(9000);
      expect(elapsed).toBeLessThanOrEqual(11500);
      // 時間到了，進清單也沒有復原，那筆維持丟掉。
      await byId(page, 'recover-row-trash').click();
      await byId(page, 'trash-sheet').waitFor({ state: 'visible' });
      expect(await byId(page, 'trash-undo-bar').count()).toBe(0);
      expect(await byId(page, 'trash-item-wo167-trash').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  it('D-01：整個關掉「找回」再重開，丟掉後的復原不再出現', async () => {
    const { context, page } = await open(PORTRAIT, `/p/${BOOK}/write/c1`);
    try {
      await byId(page, 'format-more-topbar').click();
      await byId(page, 'format-menu-recover-open').click();
      await byId(page, 'recover-row-trash').click();
      await byId(page, 'trash-item-wo167-trash').click();
      await byId(page, 'trash-discard').click();
      await byId(page, 'trash-discard-confirm').click();
      await byId(page, 'trash-undo-bar').waitFor({ state: 'visible' });
      await byId(page, 'trash-close').click();
      await byId(page, 'recover-sheet').waitFor({ state: 'detached' });

      await byId(page, 'format-more-topbar').click();
      await byId(page, 'format-menu-recover-open').click();
      await byId(page, 'recover-row-trash').click();
      await byId(page, 'trash-sheet').waitFor({ state: 'visible' });
      expect(await byId(page, 'trash-undo-bar').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  it('橫放：總頁與清單都排得下、點得到', async () => {
    const { context, page } = await open(LANDSCAPE, `/p/${BOOK}/write/c1`);
    try {
      await byId(page, 'format-more-landscape').click();
      await byId(page, 'format-menu-recover-open').click();
      for (const id of ['recover-close', 'recover-tab-deleted', 'recover-tab-versions', 'recover-row-trash']) {
        await expectInside(byId(page, id), LANDSCAPE);
      }
      await shot(page, '橫放-總頁-844x390');
      await byId(page, 'recover-row-trash').click();
      await expectInside(byId(page, 'recover-back'), LANDSCAPE);
      await expectInside(byId(page, 'trash-close'), LANDSCAPE);
      await shot(page, '橫放-刪稿暫存區清單-844x390');
      await byId(page, 'recover-back').click();
      await byId(page, 'recover-close').click();
      await byId(page, 'recover-sheet').waitFor({ state: 'detached' });
    } finally {
      await context.close();
    }
  }, 90000);
});
