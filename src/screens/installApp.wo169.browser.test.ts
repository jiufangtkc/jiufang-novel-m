// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-169：「安裝成 App」真實瀏覽器畫面測試。
 * 嚴格遵守 noForceClick 守衛：全程使用真實點擊（locator.click()）、keyboard.press 與【範例】假稿資料。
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

const SEED = [
  {
    id: 'wo169-demo',
    title: '【範例】月台上的狐狸',
    updatedLabel: '剛剛',
    bookGoal: 50000,
    shape: 'novel',
    nodes: [
      { id: 'c1', type: 'file', title: '第一章', progress: 'Draft', content: '【範例】正文。', expanded: true },
    ],
    cards: [],
  },
];

describe('WO-169「安裝成 App」畫面測試（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo169-browser-'));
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

  async function openPage({
    viewport,
    route = '/',
    userAgent,
    platform,
    maxTouchPoints = 0,
    isMobile = /iPhone|iPod|Mobile/i.test(userAgent || ''),
    standalone = false,
    nativePromptOutcome = null,
  }) {
    const context = await browser.newContext({
      viewport,
      hasTouch: maxTouchPoints > 0,
      isMobile,
    });
    await context.addInitScript(
      ({ projects, ua, plat, touchPoints, isStandalone, promptOutcome }) => {
        const store = window.localStorage;
        if (!store.getItem('jiufang-novel-m.outline.v1')) {
          store.setItem('jiufang-novel-m.outline.v1', projects);
          store.setItem('jiufang-novel-m.onboarding.v1', JSON.stringify({ status: 'done', at: '2026-12-10T00:00:00+08:00' }));
          store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
        }
        if (ua) {
          Object.defineProperty(window.navigator, 'userAgent', { get: () => ua, configurable: true });
        }
        if (plat) {
          Object.defineProperty(window.navigator, 'platform', { get: () => plat, configurable: true });
        }
        Object.defineProperty(window.navigator, 'maxTouchPoints', { get: () => touchPoints, configurable: true });
        if (isStandalone) {
          const origMatchMedia = window.matchMedia.bind(window);
          window.matchMedia = (q) =>
            q === '(display-mode: standalone)'
              ? { matches: true, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {} }
              : origMatchMedia(q);
        }
        if (promptOutcome) {
          const captured = { beforeinstallprompt: [], appinstalled: [] };
          const origAdd = window.addEventListener.bind(window);
          window.addEventListener = (type, listener, options) => {
            if (type === 'beforeinstallprompt' || type === 'appinstalled') {
              captured[type].push(listener);
            }
            return origAdd(type, listener, options);
          };
          origAdd('load', () => {
            window.setTimeout(() => {
              const ev = {
                preventDefault: () => {},
                prompt: async () => {},
                userChoice: Promise.resolve({ outcome: promptOutcome }),
              };
              for (const fn of captured.beforeinstallprompt) fn(ev);
            }, 50);
          });
        }
      },
      {
        projects: JSON.stringify(SEED),
        ua: userAgent,
        plat: platform,
        touchPoints: maxTouchPoints,
        isStandalone: standalone,
        promptOutcome: nativePromptOutcome,
      },
    );
    const page = await context.newPage();
    await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
    return { context, page };
  }

  it('iPhone 直放：首頁連結並排且 ≥44×44、真實點擊開出底部面板、支援「知道了」／×／Esc／面板外關閉且焦點回按鈕', async () => {
    const { context, page } = await openPage({
      viewport: { width: 390, height: 844 },
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    try {
      const importBtn = page.locator('[data-testid="import-text-file"]');
      const installBtn = page.locator('[data-testid="home-install-app"]');
      await installBtn.waitFor({ state: 'visible' });

      const importBox = await importBtn.boundingBox();
      const installBox = await installBtn.boundingBox();
      expect(importBox.height).toBeGreaterThanOrEqual(44);
      expect(installBox.height).toBeGreaterThanOrEqual(44);
      expect(installBox.width).toBeGreaterThanOrEqual(44);
      expect(installBox.x).toBeGreaterThan(importBox.x + importBox.width);
      expect(Math.abs(importBox.y - installBox.y)).toBeLessThan(6);

      await installBtn.click();
      const dialog = page.locator('[data-testid="install-guide-dialog"]');
      await dialog.waitFor({ state: 'visible' });
      expect(await dialog.getAttribute('data-presentation')).toBe('sheet');
      const dialogText = await dialog.innerText();
      expect(dialogText).toContain('安裝成 App');
      expect(dialogText).toContain('如果看到「打開為網頁 App」，請保持打開。');
      expect(dialogText).toContain('主畫面上的 App 和 Safari 裡的稿子是分開存的');

      // 關閉後焦點回到原本按鈕
      await page.locator('[data-testid="install-guide-confirm"]').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.locator('[data-testid="home-install-app"]:focus').waitFor({ state: 'visible' });

      // 再開一次用 Esc 關閉
      await installBtn.click();
      await dialog.waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });

      // 再開一次點面板外遮罩關閉
      await installBtn.click();
      await dialog.waitFor({ state: 'visible' });
      await page.mouse.click(10, 10);
      await dialog.waitFor({ state: 'hidden' });
    } finally {
      await context.close();
    }
  });

  it('iPhone 橫放（844×390）：底部面板切兩欄且不超出視窗；設定頁「關於」區位置正確', async () => {
    const { context, page } = await openPage({
      viewport: { width: 844, height: 390 },
      route: '/p/wo169-demo/settings',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    try {
      const settingsInstall = page.locator('[data-testid="about-install-button"]');
      await settingsInstall.waitFor({ state: 'visible' });
      expect(await settingsInstall.innerText()).toBe('安裝成 App');

      await settingsInstall.click();
      const dialog = page.locator('[data-testid="install-guide-dialog"]');
      await dialog.waitFor({ state: 'visible' });
      expect(await dialog.getAttribute('data-presentation')).toBe('sheet');
      expect(await dialog.getAttribute('data-landscape-split')).toBe('true');

      const box = await dialog.boundingBox();
      expect(box.y + box.height).toBeLessThanOrEqual(391);
      await page.locator('[data-testid="install-guide-close"]').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.locator('[data-testid="about-install-button"]:focus').waitFor({ state: 'visible' });
    } finally {
      await context.close();
    }
  });

  it('iPad 分割畫面與電腦窄視窗／矮視窗一律顯示置中小視窗；Firefox 顯示對應教學；standalone 與原生安裝流程跨頁同步', async () => {
    // iPad 全尺寸
    {
      const { context, page } = await openPage({
        viewport: { width: 744, height: 1133 },
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
        isMobile: false,
      });
      try {
        await page.locator('[data-testid="home-install-app"]').click();
        const dialog = page.locator('[data-testid="install-guide-dialog"]');
        await dialog.waitFor({ state: 'visible' });
        expect(await dialog.getAttribute('data-presentation')).toBe('dialog');
      } finally {
        await context.close();
      }
    }

    // iPad 分割畫面窄視窗（寬度 < 600）仍為置中小視窗
    {
      const { context, page } = await openPage({
        viewport: { width: 375, height: 1024 },
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
        isMobile: false,
      });
      try {
        await page.locator('[data-testid="home-install-app"]').click();
        const dialog = page.locator('[data-testid="install-guide-dialog"]');
        await dialog.waitFor({ state: 'visible' });
        expect(await dialog.getAttribute('data-presentation')).toBe('dialog');
        expect(await dialog.getAttribute('data-landscape-split')).toBeNull();
      } finally {
        await context.close();
      }
    }

    // Mac Safari 窄視窗（寬度 < 600）與矮橫視窗仍為置中小視窗且不切手機兩欄
    for (const viewport of [
      { width: 420, height: 760 },
      { width: 700, height: 420 },
    ]) {
      const { context, page } = await openPage({
        viewport,
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 0,
        isMobile: false,
      });
      try {
        await page.locator('[data-testid="home-install-app"]').click();
        const dialog = page.locator('[data-testid="install-guide-dialog"]');
        await dialog.waitFor({ state: 'visible' });
        expect(await dialog.getAttribute('data-presentation')).toBe('dialog');
        expect(await dialog.getAttribute('data-landscape-split')).toBeNull();
        const text = await dialog.innerText();
        expect(text).toContain('加入 Dock 中');
        expect(text).toContain('Dock 上的 App 和 Safari 裡的稿子是分開存的');
      } finally {
        await context.close();
      }
    }

    // Windows Firefox 與 Android Firefox 各自顯示對應教學與版型
    {
      const { context, page } = await openPage({
        viewport: { width: 1280, height: 800 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0',
        platform: 'Win32',
        maxTouchPoints: 0,
        isMobile: false,
      });
      try {
        await page.locator('[data-testid="home-install-app"]').click();
        const dialog = page.locator('[data-testid="install-guide-dialog"]');
        await dialog.waitFor({ state: 'visible' });
        expect(await dialog.getAttribute('data-presentation')).toBe('dialog');
        expect(await dialog.innerText()).toContain('按網址列的「網頁應用程式」按鈕');
      } finally {
        await context.close();
      }
    }

    {
      const { context, page } = await openPage({
        viewport: { width: 390, height: 844 },
        userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
        platform: 'Linux armv8l',
        maxTouchPoints: 5,
        isMobile: true,
      });
      try {
        await page.locator('[data-testid="home-install-app"]').click();
        const dialog = page.locator('[data-testid="install-guide-dialog"]');
        await dialog.waitFor({ state: 'visible' });
        expect(await dialog.getAttribute('data-presentation')).toBe('sheet');
        expect(await dialog.innerText()).toContain('點選單，再點「加到主畫面」');
      } finally {
        await context.close();
      }
    }

    // standalone 時首頁與設定頁皆隱藏
    {
      const { context, page } = await openPage({
        viewport: { width: 390, height: 844 },
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
        standalone: true,
      });
      try {
        await page.locator('[data-testid="import-text-file"]').waitFor({ state: 'visible' });
        expect(await page.locator('[data-testid="home-install-app"]').count()).toBe(0);
      } finally {
        await context.close();
      }
    }

    {
      const { context, page } = await openPage({
        viewport: { width: 390, height: 844 },
        route: '/p/wo169-demo/settings',
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
        standalone: true,
      });
      try {
        await page.locator('[data-testid="about-version"]').waitFor({ state: 'visible' });
        expect(await page.locator('[data-testid="about-install-button"]').count()).toBe(0);
      } finally {
        await context.close();
      }
    }

    // Chrome 原生安裝視窗：按取消後留按鈕並顯示小字；再按打開「從瀏覽器選單安裝」面板；進到設定頁同步保留小字與面板且關閉焦點回到按鈕
    {
      const { context, page } = await openPage({
        viewport: { width: 1280, height: 800 },
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
        isMobile: false,
        nativePromptOutcome: 'dismissed',
      });
      try {
        const homeInstall = page.locator('[data-testid="home-install-app"]');
        await homeInstall.waitFor({ state: 'visible' });
        await homeInstall.click();
        await page.locator('[data-testid="home-install-hint"]').waitFor({ state: 'visible' });
        expect(await page.locator('[data-testid="home-install-hint"]').innerText()).toBe(
          '也可以從瀏覽器選單安裝',
        );

        // 首頁取消後再按：打開說明面板，關閉後焦點回到首頁按鈕
        await homeInstall.click();
        const dialog = page.locator('[data-testid="install-guide-dialog"]');
        await dialog.waitFor({ state: 'visible' });
        expect(await dialog.getAttribute('data-guide-kind')).toBe('browser-menu');
        expect(await dialog.getAttribute('data-presentation')).toBe('dialog');
        expect(await dialog.innerText()).toContain('也可以從瀏覽器選單安裝');
        await page.locator('[data-testid="install-guide-confirm"]').click();
        await dialog.waitFor({ state: 'hidden' });
        await page.locator('[data-testid="home-install-app"]:focus').waitFor({ state: 'visible' });

        // 切進設定頁確認小字同步保留，再按打開說明面板且關閉焦點回到設定頁按鈕
        await page.locator('[data-testid="project-card"] a.project-main').click();
        await page.locator('[data-testid="nav-rail"] [data-testid="nav-settings"]').click();
        const settingsInstall = page.locator('[data-testid="about-install-button"]');
        await settingsInstall.waitFor({ state: 'visible' });
        await page.locator('[data-testid="about-install-hint"]').waitFor({ state: 'visible' });
        expect(await page.locator('[data-testid="about-install-hint"]').innerText()).toBe(
          '也可以從瀏覽器選單安裝',
        );

        await settingsInstall.click();
        await dialog.waitFor({ state: 'visible' });
        expect(await dialog.getAttribute('data-guide-kind')).toBe('browser-menu');
        expect(await dialog.getAttribute('data-presentation')).toBe('dialog');
        expect(await dialog.innerText()).toContain('也可以從瀏覽器選單安裝');
        await page.locator('[data-testid="install-guide-confirm"]').click();
        await dialog.waitFor({ state: 'hidden' });
        await page.locator('[data-testid="about-install-button"]:focus').waitFor({ state: 'visible' });
      } finally {
        await context.close();
      }
    }

    // Chrome 原生安裝視窗按接受後：首頁與設定頁入口皆收起
    {
      const { context, page } = await openPage({
        viewport: { width: 1280, height: 800 },
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
        isMobile: false,
        nativePromptOutcome: 'accepted',
      });
      try {
        const homeInstall = page.locator('[data-testid="home-install-app"]');
        await homeInstall.waitFor({ state: 'visible' });
        await homeInstall.click();
        await homeInstall.waitFor({ state: 'hidden' });
        expect(await page.locator('[data-testid="home-install-hint"]').count()).toBe(0);

        await page.locator('[data-testid="project-card"] a.project-main').click();
        await page.locator('[data-testid="nav-rail"] [data-testid="nav-settings"]').click();
        await page.locator('[data-testid="about-version"]').waitFor({ state: 'visible' });
        expect(await page.locator('[data-testid="about-install-button"]').count()).toBe(0);
        expect(await page.locator('[data-testid="about-install-hint"]').count()).toBe(0);
      } finally {
        await context.close();
      }
    }
  }, 30000);
});
