// @ts-nocheck
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';

/**
 * WO-158 第 2 段：只看卡片，不會讓頁首冒出「還沒存成檔案」。
 *
 * 情境：一本已存過檔的範例稿（裝置紀錄有「上次存檔時間」，沒有未存標記）。
 * 在寫作頁確認頁首是「上次存檔」的樣子 → 切到卡片 → 點分類 → 點一張卡片查看（確認卡片真的開了）
 * → 回寫作頁，頁首仍不是「還沒存成檔案」，而且這個裝置紀錄裡該本稿沒有被標成未存。
 * 全程用真實點擊，只用範例書與假資料。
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

const BOOK_ID = 'wo158-card-view-book';
const CARD_ID = 'wo158-card-1';
const CARD_TITLE = '【範例】只看不改的角色卡';
const CARD_BODY = '【範例】這張卡片只拿來查看，不會被修改。';
const RECORD_KEY = 'jiufang-novel-m.save-record.v1';

function makeSeedProjects() {
  return [
    {
      id: BOOK_ID,
      title: '【範例】只看卡片驗證',
      updatedLabel: '剛剛',
      bookGoal: 50000,
      shape: 'novel',
      nodes: [
        {
          id: 'ch-1',
          type: 'file',
          title: '第一章　霧港',
          progress: 'Draft',
          content: '【範例】第一章的正文，已經存過檔。',
          expanded: true,
        },
      ],
      cards: [
        {
          id: CARD_ID,
          parent_id: null,
          category: 'character',
          title: CARD_TITLE,
          content: CARD_BODY,
          color: '#3C3F41',
          is_collapsed: 0,
          sort_order: 1,
        },
      ],
    },
  ];
}

async function seedSavedBook(context) {
  await context.addInitScript(
    ({ projectsJson, onboardingJson, bookId, recordKey }) => {
      try {
        const store = window.localStorage;
        // 只在第一次放；之後 App 自己寫的內容不能被蓋掉
        if (!store.getItem('jiufang-novel-m.outline.v1')) {
          store.setItem('jiufang-novel-m.outline.v1', projectsJson);
          store.setItem('jiufang-novel-m.onboarding.v1', onboardingJson);
          store.setItem('jiufang-novel-m.whats-new-seen.v1', '999.0.0');
        }
        if (!store.getItem(recordKey)) {
          const savedAt = Date.now() - 60_000;
          store.setItem(
            recordKey,
            JSON.stringify({
              saveMeta: {
                [bookId]: {
                  lastAutoSaveMs: null,
                  lastManualSaveMs: savedAt,
                  lastExportMs: null,
                  lastProjectSaveMs: savedAt,
                  dirtySinceFileSave: false,
                },
              },
              logsById: {},
              goalById: {},
              exportedFiles: {},
              startedById: { [bookId]: savedAt },
            }),
          );
        }
      } catch {
        // ignore
      }
    },
    {
      projectsJson: JSON.stringify(makeSeedProjects()),
      onboardingJson: JSON.stringify({ status: 'done', at: '2026-11-25T00:00:00+08:00' }),
      bookId: BOOK_ID,
      recordKey: RECORD_KEY,
    },
  );
}

async function savedRecordOf(context) {
  const state = await context.storageState();
  for (const origin of state.origins) {
    const item = origin.localStorage.find((entry) => entry.name === RECORD_KEY);
    if (item) return JSON.parse(item.value);
  }
  return null;
}

describe('WO-158 只看卡片不會冒出「還沒存成檔案」（真實瀏覽器）', () => {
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
    outDir = mkdtempSync(path.join(os.tmpdir(), 'wo158-browser-'));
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

  it('已存過的稿子：進卡片、查看一張卡片、回寫作頁，頁首仍是「上次存檔」，裝置紀錄沒有未存標記', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await seedSavedBook(context);
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/p/${BOOK_ID}/write/ch-1`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-testid="writing-input"]').waitFor({ state: 'visible' });

      // 前提：這本稿頁首是「上次存檔」，不是「還沒存成檔案」
      const header = page.locator('[data-testid="save-header-status"]');
      await header.waitFor({ state: 'visible' });
      expect(await header.getAttribute('data-save-header-kind')).toBe('time');

      // 進卡片、點分類、點卡片查看
      await page.locator('[data-testid="nav-rail"] [data-testid="nav-cards"]').click();
      await page.locator('[data-testid="cards-screen"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="category-row-character"]').click();
      const select = page.locator(`[data-testid="card-select-${CARD_ID}"]`);
      await select.waitFor({ state: 'visible' });
      await select.click();

      // 卡片確實開了：被選取，內容欄看得到這張卡片的內容
      expect(await select.getAttribute('aria-current')).toBe('true');
      const detail = page.locator('[data-testid="cards-col-detail"]');
      await detail.getByText(CARD_BODY).first().waitFor({ state: 'visible' });

      // 回寫作頁
      await page.locator('[data-testid="nav-rail"] [data-testid="nav-write"]').click();
      await page.locator('[data-testid="writing-input"]').waitFor({ state: 'visible' });

      const headerAfter = page.locator('[data-testid="save-header-status"]');
      await headerAfter.waitFor({ state: 'visible' });
      expect(await headerAfter.getAttribute('data-save-header-kind')).toBe('time');
      expect(await page.getByText('還沒存成檔案').count()).toBe(0);

      // 裝置紀錄：這本稿仍是已存過、沒有被標成未存
      const record = await savedRecordOf(context);
      expect(record).not.toBeNull();
      const meta = record.saveMeta[BOOK_ID];
      expect(meta).toBeTruthy();
      expect(meta.dirtySinceFileSave === true).toBe(false);
      expect(meta.lastProjectSaveMs).toBeGreaterThan(0);
    } finally {
      await context.close();
    }
  }, 90000);
});
