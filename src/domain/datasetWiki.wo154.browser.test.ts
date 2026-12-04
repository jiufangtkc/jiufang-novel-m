// @ts-nocheck
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPlaywright, resolveChromiumExecutable } from '../../qa/playwright-env.mjs';
import { planDatasetExport } from './datasetExport';
import { datasetWikiHtml } from './datasetWikiHtml';
import { fakeBookNodes } from './testing/wo103FakeBook';
import {
  DATASET_BOOK_TITLE,
  DATASET_CATEGORIES_META,
  DATASET_CATEGORY_ORDER,
  datasetFixtureCards,
} from './testing/wo153DatasetFixture';

/**
 * WO-154：真的用瀏覽器以 file:// 打開匯出的網頁。沒有 Chromium 的環境整組略過（與其他 browser 測試相同）。
 * 資料全是程式組出的範例，不碰真稿或 .db。
 */

function hasBrowserRuntime(): boolean {
  try {
    return Boolean(resolveChromiumExecutable(loadPlaywright()));
  } catch {
    return false;
  }
}

const canRunBrowser = hasBrowserRuntime();
const NOW = new Date(2026, 11, 4, 14, 1);

function exportHtml(cards = datasetFixtureCards()): string {
  const plan = planDatasetExport({
    bookTitle: DATASET_BOOK_TITLE,
    source: { cards, categoryOrder: DATASET_CATEGORY_ORDER, categoriesMeta: DATASET_CATEGORIES_META },
    nodes: fakeBookNodes(),
    scope: 'all',
  });
  return datasetWikiHtml(plan, NOW);
}

describe.skipIf(!canRunBrowser)('WO-154 網頁在瀏覽器裡（file://）', () => {
  let dir = '';
  let browser = null;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'wo154-wiki-'));
    const pw = loadPlaywright();
    browser = await pw.chromium.launch({ executablePath: resolveChromiumExecutable(pw), args: ['--no-sandbox'] });
  });
  afterAll(async () => {
    await browser?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function open(html: string, viewport = { width: 1200, height: 800 }) {
    const file = path.join(dir, `wiki-${Math.random().toString(36).slice(2)}.html`);
    writeFileSync(file, html, 'utf8');
    const page = await browser.newPage({ viewport });
    const requests: string[] = [];
    const errors: string[] = [];
    const dialogs: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    await page.goto(pathToFileURL(file).href);
    return { page, requests, errors, dialogs };
  }

  it('首頁、卡片頁、時間線、搜尋都能用，沒有連外也沒有錯誤', async () => {
    const { page, requests, errors } = await open(exportHtml());
    expect(await page.textContent('.home-title')).toBe(DATASET_BOOK_TITLE);
    expect(await page.textContent('.kicker')).toContain('2026年12月4日');
    expect(await page.locator('.nav-cat').count()).toBe(5);

    await page.click('a.nav-sub >> text=沈雨晴');
    expect(await page.textContent('h1')).toBe('沈雨晴');
    expect(await page.locator('.dot').count()).toBeGreaterThan(0);
    expect(await page.locator('.block h2').first().textContent()).toContain('子卡');

    await page.click('a.nav-item >> text=時間線');
    expect(await page.locator('.tl-item').count()).toBe(2);
    expect(await page.locator('.tl-item .node.hollow').count()).toBe(1);

    await page.fill('#searchInput', '燈塔');
    await page.press('#searchInput', 'Enter');
    expect(await page.locator('.result').count()).toBeGreaterThan(0);
    expect(await page.locator('mark').count()).toBeGreaterThan(0);

    await page.fill('#searchInput', '不存在的詞');
    await page.press('#searchInput', 'Enter');
    expect(await page.textContent('.empty')).toBe('沒有找到含「不存在的詞」的卡片。');

    expect(errors).toEqual([]);
    expect(requests.filter((url) => !url.startsWith('file:'))).toEqual([]);
    await page.close();
  });

  it('惡意內容不會執行，也不會變成 DOM 裡的 script 或圖片', async () => {
    const cards = [
      ...datasetFixtureCards(),
      {
        id: 'evil',
        parent_id: null,
        category: 'character',
        title: '<img src=x onerror="window.__pwned=1">',
        content: '<script>window.__pwned=2</script> [x](javascript:window.__pwned=3) <b onmouseover=1>粗</b>',
        color: '#3C3F41',
        is_collapsed: 0,
        sort_order: 99,
      },
    ];
    const { page, errors, dialogs } = await open(exportHtml(cards));
    await page.locator('a.nav-sub', { hasText: 'onerror' }).click();
    expect(await page.locator('main img, main script, main b').count()).toBe(0);
    expect(await page.locator('a[href^="javascript"]').count()).toBe(0);
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    expect(errors).toEqual([]);
    expect(dialogs).toEqual([]);
    await page.close();
  });

  it('窄螢幕：目錄收成按鈕，點開有抽屜，Escape 關閉', async () => {
    const { page } = await open(exportHtml(), { width: 390, height: 800 });
    expect(await page.isVisible('#menuBtn')).toBe(true);
    expect(await page.evaluate(() => document.body.classList.contains('nav-open'))).toBe(false);
    await page.click('#menuBtn');
    expect(await page.evaluate(() => document.body.classList.contains('nav-open'))).toBe(true);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.body.classList.contains('nav-open'))).toBe(false);
    const box = await page.locator('#menuBtn').boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    await page.close();
  });

  it('只匯出沒有時間軸的範圍時，目錄與首頁都沒有時間線', async () => {
    const plan = planDatasetExport({
      bookTitle: DATASET_BOOK_TITLE,
      source: { cards: datasetFixtureCards(), categoryOrder: DATASET_CATEGORY_ORDER, categoriesMeta: DATASET_CATEGORIES_META },
      nodes: fakeBookNodes(),
      scope: 'selected',
      selected: new Set(['character']),
    });
    const { page } = await open(datasetWikiHtml(plan, NOW));
    expect(await page.locator('a.nav-item >> text=時間線').count()).toBe(0);
    expect(await page.locator('a[href="#/timeline"]').count()).toBe(0);
    await page.close();
  });
});
