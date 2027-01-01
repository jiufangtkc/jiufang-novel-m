// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-183：介面字級真實瀏覽器驗證。
 * 全程只用範例資料與真實點擊／鍵盤操作，唯讀量測以 waitForFunction 與 boundingBox 進行。
 */

const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const screenshotDir = process.env.WO183_SCREENSHOT_DIR || '';

function hasBrowserRuntime(): boolean {
  try {
    return Boolean(resolveChromiumExecutable(loadPlaywright()));
  } catch {
    return false;
  }
}
const canRunBrowser = hasBrowserRuntime();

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
export function registerSW() {
  return async () => {};
}`;

function stubPwaRegisterPlugin() {
  const virtualId = 'virtual:pwa-register';
  const resolvedId = '\0virtual:pwa-register';
  return {
    name: 'stub-pwa-register-wo183',
    resolveId(id) {
      return id === virtualId ? resolvedId : null;
    },
    load(id) {
      return id === resolvedId ? STUB_SOURCE : null;
    },
  };
}

const BOOK_ID = 'wo183-ui-font-book';

function makeSeedProjects() {
  return [
    {
      id: BOOK_ID,
      title: '【範例】介面字級驗證',
      updatedLabel: '剛剛',
      bookGoal: 50000,
      shape: 'novel',
      nodes: [
        {
          id: 'vol-1',
          type: 'folder',
          title: '第一卷　霧港',
          expanded: true,
          children: [
            {
              id: 'ch-1',
              type: 'file',
              title: '第一章　月台上的狐狸',
              progress: 'Draft',
              content: '【範例】列車進站時，月台上的燈剛亮起來。\n\n她把圍巾往領口拉緊，聽見遠處傳來輕輕的腳步聲。',
              expanded: true,
            },
            {
              id: 'ch-2',
              type: 'file',
              title: '第二章　港邊的舊書店',
              progress: '1st Edit',
              content: '【範例】書店門上的銅鈴響了兩聲，櫃檯後沒有人。',
              expanded: true,
            },
          ],
        },
      ],
      cards: [],
    },
  ];
}

async function prepareContext(browser, viewport, extraStore = {}) {
  const context = await browser.newContext({ viewport, locale: 'zh-TW' });
  await context.addInitScript(
    ({ projectsJson, onboardingJson, extra }) => {
      try {
        const store = window.localStorage;
        if (!store.getItem('jiufang-novel-m.outline.v1')) {
          store.setItem('jiufang-novel-m.outline.v1', projectsJson);
          store.setItem('jiufang-novel-m.onboarding.v1', onboardingJson);
          store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
          for (const [key, value] of Object.entries(extra)) {
            store.setItem(key, value);
          }
        }
      } catch {
        // ignore
      }
    },
    {
      projectsJson: JSON.stringify(makeSeedProjects()),
      onboardingJson: JSON.stringify({ status: 'done', at: '2026-12-01T00:00:00+08:00' }),
      extra: extraStore,
    },
  );
  return context;
}

async function readUiMetrics(page) {
  const handle = await page.waitForFunction(() => {
    const html = document.documentElement;
    const h1 = document.querySelector('.topbar h1');
    const navLink = document.querySelector('[data-testid="nav-settings"]');
    const uiBtn = document.querySelector('[data-testid="ui-font-increase"]');
    const preview = document.querySelector('[data-testid="body-font-preview"]');
    const editor = document.querySelector('textarea.editor-input');
    const treeName = document.querySelector('.tree-row .node-name');
    const folderName = document.querySelector('.tree-row .folder-name');
    const bookRow = document.querySelector('.book-name-row');
    const settingStrong = document.querySelector('.setting-row strong');
    const px = (el) => (el ? parseFloat(getComputedStyle(el).fontSize) : null);
    const width = (el) => (el ? el.getBoundingClientRect().width : null);
    const scrollInfo = (el) =>
      el ? { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth } : null;
    return {
      uiVar: getComputedStyle(html).getPropertyValue('--ui-font-scale').trim(),
      bodyVar: getComputedStyle(html).getPropertyValue('--body-font-scale').trim(),
      uiStorage: window.localStorage.getItem('jiufang-novel-m.ui-font-scale.v1'),
      bodyStorage: window.localStorage.getItem('jiufang-novel-m.body-font-scale.v1'),
      htmlFontSize: px(html),
      h1FontSize: px(h1),
      navFontSize: px(navLink),
      uiBtnFontSize: px(uiBtn),
      bookRowFontSize: px(bookRow),
      settingStrongFontSize: px(settingStrong),
      previewFontSize: px(preview),
      editorFontSize: px(editor),
      editorWidth: width(editor),
      treeNameFontSize: px(treeName),
      folderNameFontSize: px(folderName),
      innerWidth: window.innerWidth,
      docScrollWidth: html.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      scrollPaneInfo: scrollInfo(document.querySelector('.scroll-pane')),
      layout: html.dataset.layout ?? '',
      pointer: html.dataset.pointer ?? '',
    };
  });
  return handle.jsonValue();
}

async function maybeShot(page, name) {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: path.join(screenshotDir, name), fullPage: false });
}

describe.skipIf(!canRunBrowser)('WO-183：介面字級真實瀏覽器驗證', () => {
  let outDir;
  let server;
  let baseUrl;
  let browser;

  beforeAll(async () => {
    const pw = await loadPlaywright();
    const executablePath = resolveChromiumExecutable(pw);
    expect(executablePath, '找不到本機 Chromium 執行檔').toBeTruthy();

    const appVersion = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
    const { build } = await import('vite');
    const react = (await import('@vitejs/plugin-react')).default;
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo183-browser-'));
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

  it('設定頁 A−／A＋ 與方向鍵立即生效、重新載入後保留，且與正文字級互不影響', async () => {
    const context = await prepareContext(
      browser,
      { width: 390, height: 844 },
      { 'jiufang-novel-m.input-mode.v1': 'touch' },
    );
    try {
      const page = await context.newPage();
      await page.goto(`${baseUrl}/p/${BOOK_ID}/settings`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-testid="ui-font-setting"]').waitFor({ state: 'visible' });

      const base = await readUiMetrics(page);
      expect(base.uiVar).toBe('100');
      expect(base.h1FontSize).toBeCloseTo(18, 1);
      expect(base.navFontSize).toBeCloseTo(12, 1);
      expect(base.previewFontSize).toBeCloseTo(18, 1);

      // 點擊放大一次（110%）與鍵盤方向鍵再放大一次（120%）
      await page.locator('[data-testid="ui-font-increase"]').click();
      expect((await page.locator('[data-testid="ui-font-value"]').innerText()).trim()).toBe('110%');

      await page.locator('[data-testid="ui-font-slider"]').focus();
      await page.keyboard.press('ArrowRight');
      expect((await page.locator('[data-testid="ui-font-value"]').innerText()).trim()).toBe('120%');

      const at120 = await readUiMetrics(page);
      expect(at120.uiVar).toBe('120');
      expect(at120.uiStorage).toBe('120');
      expect(at120.bodyStorage).toBeNull();
      expect(at120.h1FontSize).toBeCloseTo(18 * 1.2, 1);
      expect(at120.navFontSize).toBeCloseTo(12 * 1.2, 1);
      // 正文預覽不跟著介面字級變動
      expect(at120.previewFontSize).toBeCloseTo(18, 1);

      // 重新載入後仍保留 120%
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-testid="ui-font-setting"]').waitFor({ state: 'visible' });
      expect((await page.locator('[data-testid="ui-font-value"]').innerText()).trim()).toBe('120%');
      expect((await readUiMetrics(page)).uiVar).toBe('120');

      // 調大正文字級不影響介面文字
      await page.locator('[data-testid="body-font-increase"]').click();
      await page.locator('[data-testid="body-font-increase"]').click();
      const body120 = await readUiMetrics(page);
      expect(body120.bodyVar).toBe('120');
      expect(body120.uiVar).toBe('120');
      expect(body120.h1FontSize).toBeCloseTo(18 * 1.2, 1);
      expect(body120.previewFontSize).toBeCloseTo(18 * 1.2, 1);

      // 縮小到 90% 並檢查觸控目標至少 44×44
      for (let i = 0; i < 3; i += 1) {
        await page.locator('[data-testid="ui-font-decrease"]').click();
      }
      expect((await page.locator('[data-testid="ui-font-value"]').innerText()).trim()).toBe('90%');
      const at90 = await readUiMetrics(page);
      expect(at90.h1FontSize).toBeCloseTo(18 * 0.9, 1);
      expect(at90.navFontSize).toBeCloseTo(12 * 0.9, 1);
      expect(await page.locator('[data-testid="ui-font-decrease"]').isDisabled()).toBe(true);

      for (const selector of [
        '[data-testid="ui-font-decrease"]',
        '[data-testid="ui-font-increase"]',
        '[data-testid="body-font-decrease"]',
        '[data-testid="body-font-increase"]',
        '[data-testid="input-mode-touch"]',
        '[data-testid="input-mode-mouse"]',
        '[data-testid="nav-write"]:visible',
        '[data-testid="nav-settings"]:visible',
      ]) {
        const box = await page.locator(selector).boundingBox();
        expect(box, `${selector} 應可見`).not.toBeNull();
        expect(box.width, `${selector} 90% 寬度 ≥ 44`).toBeGreaterThanOrEqual(44);
        expect(box.height, `${selector} 90% 高度 ≥ 44`).toBeGreaterThanOrEqual(44);
      }

      // 調回 200% 並確認觸控目標 ≥ 44px 與無整頁橫向捲動
      await page.locator('[data-testid="ui-font-slider"]').focus();
      for (let i = 0; i < 8; i += 1) {
        await page.keyboard.press('ArrowUp');
      }
      expect((await page.locator('[data-testid="ui-font-value"]').innerText()).trim()).toBe('200%');
      expect(await page.locator('[data-testid="ui-font-increase"]').isDisabled()).toBe(true);
      const at200 = await readUiMetrics(page);
      expect(at200.docScrollWidth).toBeLessThanOrEqual(at200.innerWidth + 1);
      expect(at200.bodyScrollWidth).toBeLessThanOrEqual(at200.innerWidth + 1);

      for (const selector of [
        '[data-testid="ui-font-decrease"]',
        '[data-testid="ui-font-increase"]',
        '[data-testid="nav-write"]:visible',
        '[data-testid="nav-settings"]:visible',
      ]) {
        const box = await page.locator(selector).boundingBox();
        expect(box, `${selector} 200% 應可見`).not.toBeNull();
        expect(box.width, `${selector} 200% 寬度 ≥ 44`).toBeGreaterThanOrEqual(44);
        expect(box.height, `${selector} 200% 高度 ≥ 44`).toBeGreaterThanOrEqual(44);
      }
    } finally {
      await context.close();
    }
  }, 60000);

  it('介面字級 100% 與 200% 下，正文編輯區字級與欄寬完全不變', async () => {
    const context = await prepareContext(
      browser,
      { width: 1440, height: 900 },
      { 'jiufang-novel-m.input-mode.v1': 'touch' },
    );
    try {
      const page = await context.newPage();
      await page.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
      await page.locator('textarea.editor-input').waitFor({ state: 'visible' });
      const w100 = await readUiMetrics(page);
      expect(w100.editorFontSize).toBeCloseTo(18, 1);
      expect(w100.treeNameFontSize).toBeCloseTo(16, 1);

      // 切到設定頁調成 200%，再切回寫作頁比較正文與目錄
      await page.locator('[data-testid="nav-settings"]:visible').click();
      await page.locator('[data-testid="ui-font-setting"]').waitFor({ state: 'visible' });
      for (let i = 0; i < 7; i += 1) {
        await page.locator('[data-testid="ui-font-increase"]').click();
      }
      await page.locator('[data-testid="nav-write"]:visible').click();
      await page.locator('textarea.editor-input').waitFor({ state: 'visible' });
      const w200 = await readUiMetrics(page);
      expect(w200.uiVar).toBe('200');
      expect(w200.editorFontSize).toBeCloseTo(18, 1);
      expect(Math.abs(w200.editorWidth - w100.editorWidth)).toBeLessThanOrEqual(1);
      expect(w200.treeNameFontSize).toBeCloseTo(32, 1);
      expect(w200.folderNameFontSize).toBeCloseTo(32, 1);
    } finally {
      await context.close();
    }
  }, 60000);

  it('沒有另外指定字級的一般按鈕，字級會跟著介面字級放大', async () => {
    const context = await prepareContext(browser, { width: 768, height: 1024 }, {
      'jiufang-novel-m.input-mode.v1': 'touch',
    });
    try {
      const page = await context.newPage();
      for (const scale of [100, 200]) {
        await page.goto(`${baseUrl}/p/${BOOK_ID}/settings`, { waitUntil: 'domcontentloaded' });
        await page.locator('[data-testid="ui-font-setting"]').waitFor({ state: 'visible' });
        if (scale === 200) {
          for (let i = 0; i < 7; i += 1) {
            await page.locator('[data-testid="ui-font-increase"]').click();
          }
        }

        await page.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
        await page.locator('.topbar-tree-button .tree-toggle-label').waitFor({ state: 'visible' });
        const treeHandle = await page.waitForFunction(() => {
          const label = document.querySelector('.topbar-tree-button .tree-toggle-label');
          return label ? getComputedStyle(label).fontSize : false;
        });
        const treeSize = parseFloat(await treeHandle.jsonValue());
        expect(treeSize).toBeCloseTo(13.333333 * scale / 100, 1);

        await page.goto(`${baseUrl}/p/${BOOK_ID}/overview`, { waitUntil: 'domcontentloaded' });
        await page.locator('.overview-banner-go').waitFor({ state: 'visible' });
        const overviewHandle = await page.waitForFunction(() => {
          const button = document.querySelector('.overview-banner-go');
          if (!button) return false;
          return {
            scale: document.documentElement.style.getPropertyValue('--ui-font-scale'),
            size: parseFloat(getComputedStyle(button).fontSize),
          };
        });
        const overview = await overviewHandle.jsonValue();
        expect(overview.scale).toBe(String(scale));
        expect(overview.size).toBeCloseTo(13.333333 * scale / 100, 1);
      }
    } finally {
      await context.close();
    }
  }, 60000);

  for (const scenario of [
    { name: 'phone-portrait', label: '手機直拿 390×844（觸控）', viewport: { width: 390, height: 844 }, pointer: 'touch' },
    { name: 'phone-landscape', label: '手機橫拿 844×390（觸控）', viewport: { width: 844, height: 390 }, pointer: 'touch' },
    { name: 'medium', label: '中等寬度 768×1024（觸控）', viewport: { width: 768, height: 1024 }, pointer: 'touch' },
    { name: 'wide-touch', label: '寬版 1440×900（觸控）', viewport: { width: 1440, height: 900 }, pointer: 'touch' },
    { name: 'wide-mouse', label: '電腦緊湊 1440×900（滑鼠）', viewport: { width: 1440, height: 900 }, pointer: 'mouse' },
  ]) {
    it(`${scenario.label}：100% 與 200% 無整頁橫向捲動且主要按鈕可點`, async () => {
      for (const scale of ['100', '200']) {
        const context = await prepareContext(browser, scenario.viewport, {
          'jiufang-novel-m.input-mode.v1': scenario.pointer,
          'jiufang-novel-m.ui-font-scale.v1': scale,
        });
        try {
          const page = await context.newPage();

          // 設定頁
          await page.goto(`${baseUrl}/p/${BOOK_ID}/settings`, { waitUntil: 'domcontentloaded' });
          await page.locator('[data-testid="ui-font-setting"]').waitFor({ state: 'visible' });
          const sMetrics = await readUiMetrics(page);
          expect(sMetrics.docScrollWidth, `${scenario.label} 設定頁 ${scale}%`).toBeLessThanOrEqual(sMetrics.innerWidth + 1);
          expect(sMetrics.bodyScrollWidth, `${scenario.label} 設定頁 body ${scale}%`).toBeLessThanOrEqual(sMetrics.innerWidth + 1);
          // 把介面字級列捲到可視位置方便截圖檢查
          await page.locator('[data-testid="ui-font-setting"]').scrollIntoViewIfNeeded();
          await maybeShot(page, `${scenario.name}-settings-${scale}.png`);

          // 寫作頁（含目錄或編輯區）
          await page.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
          await page.locator('textarea.editor-input').waitFor({ state: 'visible' });
          const wMetrics = await readUiMetrics(page);
          expect(wMetrics.docScrollWidth, `${scenario.label} 寫作頁 ${scale}%`).toBeLessThanOrEqual(wMetrics.innerWidth + 1);
          expect(wMetrics.bodyScrollWidth, `${scenario.label} 寫作頁 body ${scale}%`).toBeLessThanOrEqual(wMetrics.innerWidth + 1);
          await maybeShot(page, `${scenario.name}-write-${scale}.png`);

          if (scenario.pointer === 'mouse') {
            // 電腦緊湊模式確認目錄字級跟著放大（14px → 28px）
            expect(wMetrics.treeNameFontSize).toBeCloseTo(14 * (Number(scale) / 100), 1);
          }

          if (scenario.name === 'phone-portrait' || scenario.name === 'medium') {
            // 確認分頁列在畫面內且可點擊
            const navBox = await page.locator('[data-testid="nav-settings"]:visible').boundingBox();
            expect(navBox).not.toBeNull();
            expect(navBox.x + navBox.width).toBeLessThanOrEqual(scenario.viewport.width + 1);
            await page.locator('[data-testid="nav-settings"]:visible').click();
            await page.locator('[data-testid="ui-font-setting"]').waitFor({ state: 'visible' });
          } else if (scenario.name === 'phone-landscape') {
            // 手機橫拿截一張目錄狀態
            await page.goto(`${baseUrl}/p/${BOOK_ID}/write`, { waitUntil: 'domcontentloaded' });
            await page.locator('.tree-row').first().waitFor({ state: 'visible' });
            const tMetrics = await readUiMetrics(page);
            expect(tMetrics.docScrollWidth).toBeLessThanOrEqual(tMetrics.innerWidth + 1);
            await maybeShot(page, `${scenario.name}-tree-${scale}.png`);
          }
        } finally {
          await context.close();
        }
      }
    }, 90000);
  }

  it('全形標點列：手機直拿與橫拿在 100% 維持原鍵寬，200% 不超出且不相鄰重疊', async () => {
    const expectedKeys = [
      'quote',
      'double-quote',
      'book-title',
      'article-title',
      'ideographic-space',
      'ellipsis',
      'dash',
    ];
    for (const scenario of [
      {
        name: 'phone-portrait',
        label: '手機直拿 390×844',
        viewport: { width: 390, height: 844 },
        baseKey: 44,
        baseLong: 60,
        minTouch: 44,
      },
      {
        name: 'phone-landscape',
        label: '手機橫拿 844×390',
        viewport: { width: 844, height: 390 },
        baseKey: 36,
        baseLong: 52,
        minTouch: 36,
      },
    ]) {
      for (const scale of ['100', '200']) {
        const context = await prepareContext(browser, scenario.viewport, {
          'jiufang-novel-m.input-mode.v1': 'touch',
          'jiufang-novel-m.symbol-bar.v1': '1',
          'jiufang-novel-m.ui-font-scale.v1': scale,
        });
        try {
          const page = await context.newPage();
          await page.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
          await page.locator('textarea.editor-input').waitFor({ state: 'visible' });
          await page.locator('textarea.editor-input').click();
          await page.locator('[data-testid="symbol-bar"]').waitFor({ state: 'visible' });

          const handle = await page.waitForFunction(() => {
            const bar = document.querySelector('[data-testid="symbol-bar"]');
            const scroll = bar?.querySelector('.symbol-bar-scroll');
            const collapse = bar?.querySelector('.symbol-bar-collapse');
            const keyEls = [...(bar?.querySelectorAll('.symbol-key') ?? [])];
            if (!bar || !scroll || !collapse || keyEls.length !== 14) return false;

            const keys = keyEls.map((el) => {
              const r = el.getBoundingClientRect();
              const range = document.createRange();
              range.selectNodeContents(el);
              const tr = range.getBoundingClientRect();
              return {
                id: el.getAttribute('data-symbol-id') || '',
                isLong: el.classList.contains('is-long'),
                rect: { left: r.left, right: r.right, width: r.width, height: r.height },
                textRect: { left: tr.left, right: tr.right, width: tr.width },
                scrollWidth: el.scrollWidth,
                clientWidth: el.clientWidth,
              };
            });

            return {
              innerWidth: window.innerWidth,
              docScrollWidth: document.documentElement.scrollWidth,
              scroll: { scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth },
              collapse: {
                scrollWidth: collapse.scrollWidth,
                clientWidth: collapse.clientWidth,
                scrollHeight: collapse.scrollHeight,
                clientHeight: collapse.clientHeight,
              },
              keys,
            };
          });
          const data = await handle.jsonValue();
          const ctxLabel = `${scenario.label} ${scale}%`;

          expect(data.docScrollWidth, `${ctxLabel} 整頁不應橫向捲動`).toBeLessThanOrEqual(data.innerWidth + 1);
          expect(data.collapse.scrollWidth, `${ctxLabel} 收起鈕不應橫向溢出`).toBeLessThanOrEqual(data.collapse.clientWidth + 1);
          expect(data.collapse.scrollHeight, `${ctxLabel} 收起鈕不應垂直溢出`).toBeLessThanOrEqual(data.collapse.clientHeight + 1);

          for (let i = 0; i < data.keys.length; i += 1) {
            const k = data.keys[i];
            expect(k.textRect.left, `${ctxLabel} ${k.id} 左側不溢出`).toBeGreaterThanOrEqual(k.rect.left - 0.5);
            expect(k.textRect.right, `${ctxLabel} ${k.id} 右側不溢出`).toBeLessThanOrEqual(k.rect.right + 0.5);
            expect(k.scrollWidth, `${ctxLabel} ${k.id} scrollWidth`).toBeLessThanOrEqual(k.clientWidth + 1);
            expect(k.rect.width, `${ctxLabel} ${k.id} 最小寬度`).toBeGreaterThanOrEqual(scenario.minTouch - 0.5);
            expect(k.rect.height, `${ctxLabel} ${k.id} 最小高度`).toBeGreaterThanOrEqual(scenario.minTouch - 0.5);

            if (i < data.keys.length - 1) {
              const next = data.keys[i + 1];
              expect(k.rect.right, `${ctxLabel} ${k.id} 與 ${next.id} 不重疊`).toBeLessThanOrEqual(next.rect.left + 0.5);
            }

            if (scale === '100') {
              const expectedWidth = k.isLong ? scenario.baseLong : scenario.baseKey;
              expect(k.rect.width, `${ctxLabel} ${k.id} 寬度維持原樣`).toBeCloseTo(expectedWidth, 0);
              expect(k.rect.height, `${ctxLabel} ${k.id} 高度維持原樣`).toBeCloseTo(scenario.baseKey, 0);
            }
          }

          if (scale === '200') {
            expect(data.scroll.scrollWidth, `${ctxLabel} 標點列保留橫向捲動`).toBeGreaterThan(data.scroll.clientWidth);
            for (const id of expectedKeys) {
              const k = data.keys.find((item) => item.id === id);
              expect(k, `${ctxLabel} 找不到 ${id}`).toBeTruthy();
              const baseWidth = k.isLong ? scenario.baseLong : scenario.baseKey;
              expect(k.rect.width, `${ctxLabel} ${id} 應依內容加寬`).toBeGreaterThan(baseWidth);
            }
          }
        } finally {
          await context.close();
        }
      }
    }
  }, 90000);
});
