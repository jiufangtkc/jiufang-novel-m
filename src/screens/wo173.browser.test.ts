// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-173：正文復原小按鈕、雙指輕點復原、三指輕點重做（真實瀏覽器）。
 *
 * - 電腦寬版 1280×800：按鈕由 disabled 變可用、點下復原並顯示「已復原」；Ctrl+Z／Ctrl+Y。
 * - 手機直式 390×844：同樣的按鈕；用 CDP 送真實的多指 TouchEvent：
 *   雙指輕點 → 復原與「已復原」、三指輕點 → 重做與「已重做」、
 *   滑動超標與按住太久都不觸發（最後再用一次正常輕點證明手勢本身是通的）。
 * 全程真實點擊與真實觸控，不用 force、不用 evaluate／dispatchEvent，只用假資料。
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

function stubPwaRegisterPlugin() {
  const virtualId = 'virtual:pwa-register';
  const resolvedId = '\0virtual:pwa-register';
  return {
    name: 'stub-pwa-register-for-test',
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id === resolvedId) {
        return 'export function registerSW() { return () => Promise.resolve(); }';
      }
      return null;
    },
  };
}

const BOOK_ID = 'wo173-undo-book';
const SEED_TEXT = '【範例】既有的一句話。';
const TYPED = '新打的一段字';
const CARD_TITLE = '小明同學';
/** 第二章：超過 100 字的長段落，用來測刪稿自動收集（門檻 100 字）。 */
const LONG_TEXT = `【範例】${'這是一段用來測試的對話。'.repeat(12)}`;

function makeSeedProjects() {
  return [
    {
      id: BOOK_ID,
      title: '【範例】復原驗證',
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
        {
          id: 'ch-2',
          type: 'file',
          title: '第二章　長段落',
          progress: 'Draft',
          content: LONG_TEXT,
          expanded: true,
        },
      ],
      cards: [
        {
          id: 'wo173-card-1',
          parent_id: null,
          category: 'character',
          title: CARD_TITLE,
          content: '【範例】只拿來測名詞補全。',
          color: '#3C3F41',
          is_collapsed: 0,
          sort_order: 1,
        },
      ],
    },
  ];
}

async function seedBook(context) {
  await context.addInitScript(
    ({ projectsJson, onboardingJson }) => {
      try {
        const store = window.localStorage;
        // 只在第一次放；之後 App 自己寫的內容不能被蓋掉
        if (!store.getItem('jiufang-novel-m.outline.v1')) {
          store.setItem('jiufang-novel-m.outline.v1', projectsJson);
          store.setItem('jiufang-novel-m.onboarding.v1', onboardingJson);
          store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
        }
      } catch {
        // ignore
      }
    },
    {
      projectsJson: JSON.stringify(makeSeedProjects()),
      onboardingJson: JSON.stringify({ status: 'done', at: '2026-11-25T00:00:00+08:00' }),
    },
  );
}

/** 等到條件成立；逾時就丟錯（不是默默放過）。 */
async function until(check, what, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error(`逾時仍未成立：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function sendTouch(cdp, type, points) {
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })),
  });
}

/** 用真實觸控事件送出 n 指輕點。move：手指一起往下滑多少 px；holdMs：按住多久才放開。 */
async function multiTap(page, cdp, center, fingers, { move = 0, holdMs = 0 } = {}) {
  const points = Array.from({ length: fingers }, (_, i) => ({
    x: center.x + (i - (fingers - 1) / 2) * 40,
    y: center.y,
  }));
  await sendTouch(cdp, 'touchStart', points);
  if (move) await sendTouch(cdp, 'touchMove', points.map((p) => ({ x: p.x, y: p.y + move })));
  if (holdMs) await page.waitForTimeout(holdMs);
  await sendTouch(cdp, 'touchEnd', []);
}

describe('WO-173 正文復原小按鈕與多指輕點（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo173-browser-'));
    await build({
      configFile: false,
      root: repoRoot,
      base: '/',
      define: {
        __APP_VERSION__: JSON.stringify(appVersion),
      },
      plugins: [react(), stubPwaRegisterPlugin()],
      logLevel: 'silent',
      build: {
        outDir,
        emptyOutDir: true,
        copyPublicDir: false,
        minify: false,
        chunkSizeWarningLimit: 100000,
      },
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

  async function openWriting(page, chapterId = 'ch-1', expectedText = SEED_TEXT) {
    await page.goto(`${baseUrl}/p/${BOOK_ID}/write/${chapterId}`, { waitUntil: 'domcontentloaded' });
    const input = page.locator('[data-testid="writing-input"]');
    await input.waitFor({ state: 'visible' });
    expect(await input.inputValue()).toBe(expectedText);
    return input;
  }

  /** 點進正文、游標移到最尾端，打一段字。 */
  async function typeAtEnd(page, input, text) {
    await input.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(text);
    await until(async () => (await input.inputValue()) === SEED_TEXT + text, '正文出現新打的字');
  }

  it('電腦寬版：打字後復原鈕變可用，點下去復原並顯示「已復原」；Ctrl+Z／Ctrl+Y 也走同一套', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await seedBook(context);
    const page = await context.newPage();
    try {
      const input = await openWriting(page);
      const undoBtn = page.locator('[data-testid="editor-undo-btn"]');
      await undoBtn.waitFor({ state: 'visible' });
      expect(await undoBtn.isDisabled(), '還沒動過正文，沒有可復原的步').toBe(true);
      expect(await undoBtn.getAttribute('aria-label')).toBeTruthy();

      await typeAtEnd(page, input, TYPED);
      await until(() => undoBtn.isEnabled(), '復原鈕變可用');

      await undoBtn.click();
      expect(await input.inputValue(), '連續打的字合併成一步，一次復原回到打字前').toBe(SEED_TEXT);
      await page.locator('.toast', { hasText: '已復原' }).waitFor({ state: 'visible' });
      await until(() => undoBtn.isDisabled(), '沒有可復原的步後，按鈕回到 disabled');

      // 電腦鍵盤：重做、再復原
      await input.click();
      await page.keyboard.press('Control+y');
      expect(await input.inputValue()).toBe(SEED_TEXT + TYPED);
      await page.keyboard.press('Control+z');
      expect(await input.inputValue()).toBe(SEED_TEXT);
      await page.keyboard.press('Control+Shift+z');
      expect(await input.inputValue()).toBe(SEED_TEXT + TYPED);
    } finally {
      await context.close();
    }
  }, 90000);

  it('手機直式：復原鈕看得到、夠大、沒把標題擠沒；雙指輕點復原、三指輕點重做；滑動與按太久不觸發', async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    await seedBook(context);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    try {
      const input = await openWriting(page);
      const undoBtn = page.locator('[data-testid="editor-undo-btn"]');
      await undoBtn.waitFor({ state: 'visible' });

      // 版面：按鈕在畫面內、至少 44×44；章名標題還有位置
      const box = await undoBtn.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      const title = await page.locator('.editor .topbar h1').boundingBox();
      expect(title.width, '頁首章名不能被新按鈕擠到看不見').toBeGreaterThanOrEqual(40);

      expect(await undoBtn.isDisabled()).toBe(true);
      await typeAtEnd(page, input, TYPED);
      await until(() => undoBtn.isEnabled(), '復原鈕變可用');

      const inputBox = await input.boundingBox();
      const center = { x: inputBox.x + inputBox.width / 2, y: inputBox.y + inputBox.height / 3 };

      // 不該觸發的：滑動超標、按住太久。字不變，按鈕仍可用，也沒有提示。
      await multiTap(page, cdp, center, 2, { move: 40 });
      await multiTap(page, cdp, center, 2, { holdMs: 600 });
      await page.waitForTimeout(300);
      expect(await input.inputValue()).toBe(SEED_TEXT + TYPED);
      expect(await undoBtn.isEnabled()).toBe(true);
      expect(await page.locator('.toast', { hasText: '已復原' }).count()).toBe(0);

      // 雙指輕點 → 復原
      await multiTap(page, cdp, center, 2);
      await until(async () => (await input.inputValue()) === SEED_TEXT, '雙指輕點後正文復原');
      await page.locator('.toast', { hasText: '已復原' }).waitFor({ state: 'visible' });

      // 三指輕點 → 重做（不會被當成兩指復原）
      await multiTap(page, cdp, center, 3);
      await until(async () => (await input.inputValue()) === SEED_TEXT + TYPED, '三指輕點後正文重做');
      await page.locator('.toast', { hasText: '已重做' }).waitFor({ state: 'visible' });

      // 四指不觸發
      await multiTap(page, cdp, center, 4);
      await page.waitForTimeout(300);
      expect(await input.inputValue()).toBe(SEED_TEXT + TYPED);

      // 手機上點復原鈕也行
      await undoBtn.click();
      expect(await input.inputValue()).toBe(SEED_TEXT);
    } finally {
      await context.close();
    }
  }, 90000);

  it('必修 3：輸入「小明」後馬上點名詞補全成「小明同學」，一次 undo 回到「小明」，redo 回到「小明同學」', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await seedBook(context);
    const page = await context.newPage();
    try {
      const input = await openWriting(page);
      await input.click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('小明');
      const chip = page.locator('[data-testid="term-complete-chip"]').first();
      await chip.waitFor({ state: 'visible' });
      await chip.click();
      await until(async () => (await input.inputValue()) === SEED_TEXT + CARD_TITLE, '補全成「小明同學」');

      await page.locator('[data-testid="editor-undo-btn"]').click();
      expect(await input.inputValue(), '補全是獨立一步，不連「小明」一起不見').toBe(SEED_TEXT + '小明');
      await page.keyboard.press('Control+y');
      expect(await input.inputValue()).toBe(SEED_TEXT + CARD_TITLE);
    } finally {
      await context.close();
    }
  }, 90000);

  it('必修 4：符號列插入「」，undo 再 redo 後游標停在「」之間，接著打字落在引號裡', async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    await seedBook(context);
    const page = await context.newPage();
    try {
      const input = await openWriting(page);
      await input.click();
      await page.keyboard.press('Control+End');
      const key = page.locator('[data-testid="symbol-key-quote"]');
      await key.waitFor({ state: 'visible' });
      await key.click();
      expect(await input.inputValue()).toBe(`${SEED_TEXT}「」`);

      await page.locator('[data-testid="editor-undo-btn"]').click();
      expect(await input.inputValue()).toBe(SEED_TEXT);
      await page.keyboard.press('Control+y');
      expect(await input.inputValue()).toBe(`${SEED_TEXT}「」`);
      await page.keyboard.type('好');
      expect(await input.inputValue(), '游標要在「」之間').toBe(`${SEED_TEXT}「好」`);
    } finally {
      await context.close();
    }
  }, 90000);

  it('第 2 輪必修：選取長段落用「」包起來、繼續打字、連續 undo、再 redo：正文完整，刪稿暫存不會多出那一段', async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    await seedBook(context);
    const page = await context.newPage();
    try {
      const input = await openWriting(page, 'ch-2', LONG_TEXT);
      const notice = page.locator('[data-testid="trash-corner-notice"]');
      await input.click();
      await page.keyboard.press('Control+a');
      const key = page.locator('[data-testid="symbol-key-quote"]');
      await key.waitFor({ state: 'visible' });
      await key.click();
      const wrapped = `「${LONG_TEXT}」`;
      expect(await input.inputValue()).toBe(wrapped);

      await page.keyboard.type('繼續');
      const afterTyping = await input.inputValue();
      expect(afterTyping).toContain('繼續');

      const undoBtn = page.locator('[data-testid="editor-undo-btn"]');
      await undoBtn.click();
      expect(await input.inputValue(), '第一次 undo 拿掉剛打的字').toBe(wrapped);
      await undoBtn.click();
      expect(await input.inputValue(), '第二次 undo 拿掉引號').toBe(LONG_TEXT);

      await page.keyboard.press('Control+y');
      expect(await input.inputValue(), 'redo 取回引號，整段字仍在正文').toBe(wrapped);
      await page.keyboard.press('Control+y');
      expect(await input.inputValue()).toBe(afterTyping);

      // 整個過程文字都還在正文，不該有任何東西被收進刪稿暫存
      await page.waitForTimeout(500);
      expect(await notice.count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 90000);

  it('第 2 輪必修：真的刪掉長段落、undo、再 redo：redo 之後那一段仍會自動收進刪稿暫存', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await seedBook(context);
    const page = await context.newPage();
    try {
      const input = await openWriting(page, 'ch-2', LONG_TEXT);
      const notice = page.locator('[data-testid="trash-corner-notice"]');
      await input.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Backspace');
      expect(await input.inputValue()).toBe('');
      await notice.waitFor({ state: 'visible' });

      // undo：字回來，剛收進去的暫存項目也撤回（提示消失）
      await page.locator('[data-testid="editor-undo-btn"]').click();
      expect(await input.inputValue()).toBe(LONG_TEXT);
      await notice.waitFor({ state: 'hidden' });

      // redo：真的又刪掉一大段，要重新收進刪稿暫存
      await page.keyboard.press('Control+y');
      expect(await input.inputValue()).toBe('');
      await notice.waitFor({ state: 'visible' });
    } finally {
      await context.close();
    }
  }, 90000);

  it('必修 5：手機橫拿鍵盤開著（頁首收起）時，浮動 undo 鈕看得到、夠大、不出畫面、點得動，頁首那顆不重複顯示', async () => {
    const context = await browser.newContext({
      viewport: { width: 667, height: 375 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    await seedBook(context);
    const page = await context.newPage();
    try {
      const input = await openWriting(page);
      const floating = page.locator('[data-testid="editor-undo-floating-btn"]');
      const topbarBtn = page.locator('[data-testid="editor-undo-btn"]');

      // 鍵盤沒開、頁首看得到：只有頁首那顆
      await topbarBtn.waitFor({ state: 'visible' });
      expect(await floating.isVisible(), '頁首看得到時不顯示浮動鈕，避免重複').toBe(false);

      // 點進正文、視窗縮成鍵盤開著的高度：App 進入 landscape-writing，頁首收起
      await input.click();
      await page.setViewportSize({ width: 667, height: 220 });
      await floating.waitFor({ state: 'visible' });
      await page.locator('.editor .topbar').waitFor({ state: 'hidden' });
      expect(await topbarBtn.isVisible(), '頁首收起後頁首那顆不顯示').toBe(false);

      const box = await floating.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(667);
      expect(box.y + box.height).toBeLessThanOrEqual(220);

      // 不壓到看卡片與「⋯」浮動鈕
      const overlaps = (a, b) =>
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      const cards = await page.locator('[data-testid="toggle-cards-landscape"]').boundingBox();
      const more = await page.locator('[data-testid="format-more-landscape"]').boundingBox();
      expect(overlaps(box, cards)).toBe(false);
      expect(overlaps(box, more)).toBe(false);

      // 打字後按鈕可用，點下去 undo，鍵盤仍在（正文還是焦點）
      expect(await floating.isDisabled()).toBe(true);
      await page.keyboard.press('Control+End');
      await page.keyboard.type(TYPED);
      await until(async () => (await input.inputValue()) === SEED_TEXT + TYPED, '正文出現新打的字');
      await until(() => floating.isEnabled(), '浮動鈕變可用');
      await floating.click();
      expect(await input.inputValue()).toBe(SEED_TEXT);
      await page.locator('.toast', { hasText: '已復原' }).waitFor({ state: 'visible' });
      await page.keyboard.type('接');
      expect(await input.inputValue(), '點完按鈕正文仍有焦點，可以繼續打字').toBe(`${SEED_TEXT}接`);
    } finally {
      await context.close();
    }
  }, 90000);
});
