import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HTML_MIME, type DeliveryMode, type DeliveryResult } from '../db/fileDelivery';
import { fakeBookNodes } from '../domain/testing/wo103FakeBook';
import {
  DATASET_BOOK_TITLE,
  DATASET_CATEGORIES_META,
  DATASET_CATEGORY_ORDER,
  DELETED_CARD_TITLE,
  HIDDEN_CARD_TITLE,
  datasetFixtureCards,
} from '../domain/testing/wo153DatasetFixture';
import {
  createState,
  reduce,
  runDatasetExport,
  type DatasetExportOutcome,
  type DatasetExportRequest,
  type SampleState,
} from './sampleStore';

/**
 * WO-154：資料集匯出選「網頁（Wiki）」。全部是程式組出的範例，不碰真稿或 .db。
 * 重點：產出單一 .html、交付沿用同一條、needs-gesture 重試同一份、成功後什麼都不記。
 */

const NOW = new Date(2026, 11, 4, 14, 1);
const PROJECT_ID = `p-${Date.parse('2026-12-01T01:00:00Z')}`;

class MemoryStore {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
  vi.stubGlobal('localStorage', store);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function datasetState(cards = datasetFixtureCards()): SampleState {
  let state = createState(NOW);
  state = reduce(state, { type: 'add-project', id: PROJECT_ID, title: DATASET_BOOK_TITLE, shape: 'novel', startedMs: NOW.getTime() });
  state = reduce(state, { type: 'set-nodes', projectId: PROJECT_ID, nodes: fakeBookNodes() });
  state = reduce(state, { type: 'set-cards', projectId: PROJECT_ID, cards });
  state = reduce(state, {
    type: 'set-card-categories',
    projectId: PROJECT_ID,
    categoryOrder: DATASET_CATEGORY_ORDER,
    categoriesMeta: DATASET_CATEGORIES_META,
  });
  return state;
}

function deliverer(results: Array<DeliveryResult | Error> = ['shared']) {
  const calls: Array<{ file: File; mode?: DeliveryMode }> = [];
  const deliver = async (file: File, mode?: DeliveryMode): Promise<DeliveryResult> => {
    calls.push({ file, mode });
    const result = results[Math.min(calls.length - 1, results.length - 1)]!;
    if (result instanceof Error) throw result;
    return result;
  };
  return { deliver, calls };
}

async function exportOnce(
  state: SampleState,
  request: Partial<DatasetExportRequest> = {},
  results: Array<DeliveryResult | Error> = ['shared'],
  options: Partial<Parameters<typeof runDatasetExport>[0]> = {},
): Promise<{ outcome: DatasetExportOutcome; calls: Array<{ file: File; mode?: DeliveryMode }> }> {
  const { deliver, calls } = deliverer(results);
  const outcome = await runDatasetExport({
    request: { projectId: PROJECT_ID, format: 'wiki', scope: 'all', ...request },
    getState: () => state,
    busy: { current: false },
    deliver,
    now: () => NOW,
    ...options,
  });
  return { outcome, calls };
}

describe('WO-154 匯出資料集（網頁）：store', () => {
  it('整份：交付一個 .html，檔名與 MIME 正確，內容含活卡、不含隱藏分類與最近刪除', async () => {
    const { outcome, calls } = await exportOnce(datasetState());
    expect(outcome).toEqual({ kind: 'delivered', via: 'shared' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.mode).toBe('auto');
    const { file } = calls[0]!;
    expect(file.name).toBe('霧港範例_資料集_20261204-1401.html');
    expect(file.type).toBe(HTML_MIME);
    const html = await file.text();
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('沈雨晴');
    expect(html).not.toContain(HIDDEN_CARD_TITLE);
    expect(html).not.toContain(DELETED_CARD_TITLE);
  });

  it('自選：一個分類檔名帶分類名，兩個以上帶「自選分類」', async () => {
    const one = await exportOnce(datasetState(), { scope: 'selected', selected: new Set(['character']) });
    expect(one.calls[0]!.file.name).toBe('霧港範例_資料集_角色_20261204-1401.html');
    const two = await exportOnce(datasetState(), { scope: 'selected', selected: new Set(['world', 'timeline']) });
    expect(two.calls[0]!.file.name).toBe('霧港範例_資料集_自選分類_20261204-1401.html');
  });

  it('沒有給格式就是 Word，與 0.17.0 相同', async () => {
    const { calls } = await exportOnce(datasetState(), { format: undefined });
    expect(calls[0]!.file.name).toBe('霧港範例_資料集_20261204-1401.docx');
  });

  it('沒有活卡：回 empty、不交付空檔', async () => {
    const { outcome, calls } = await exportOnce(datasetState([]));
    expect(outcome).toEqual({ kind: 'empty' });
    expect(calls).toHaveLength(0);
    const selected = await exportOnce(datasetState(), { scope: 'selected', selected: new Set(['custom_00000000']) });
    expect(selected.outcome).toEqual({ kind: 'empty' });
  });

  it('needs-gesture：再按「儲存檔案」交付的是同一份已備妥的檔（download 模式，不重新產生）', async () => {
    const first = await exportOnce(datasetState(), {}, ['needs-gesture']);
    expect(first.outcome.kind).toBe('needs-gesture');
    if (first.outcome.kind !== 'needs-gesture') return;
    const prepared = first.outcome.prepared;
    expect(prepared.file.name.endsWith('.html')).toBe(true);
    const buildWiki = vi.fn(() => '不該被呼叫');
    const second = await exportOnce(datasetState(), {}, ['downloaded'], { prepared, buildWiki });
    expect(second.outcome).toEqual({ kind: 'delivered', via: 'downloaded' });
    expect(second.calls[0]!.file).toBe(prepared.file);
    expect(second.calls[0]!.mode).toBe('download');
    expect(buildWiki).not.toHaveBeenCalled();
  });

  it('使用者取消分享不算失敗；產生或交付出錯回 failed', async () => {
    expect((await exportOnce(datasetState(), {}, ['cancelled'])).outcome).toEqual({ kind: 'cancelled' });
    expect((await exportOnce(datasetState(), {}, [new Error('boom')])).outcome).toEqual({ kind: 'failed' });
    const broken = await exportOnce(datasetState(), {}, ['shared'], {
      buildWiki: () => {
        throw new Error('boom');
      },
    });
    expect(broken.outcome).toEqual({ kind: 'failed' });
    expect(broken.calls).toHaveLength(0);
  });

  it('成功後什麼都不記：不寫 localStorage、狀態沒被改', async () => {
    const state = datasetState();
    const before = JSON.stringify(state);
    await exportOnce(state);
    expect(store.data.size).toBe(0);
    expect(JSON.stringify(state)).toBe(before);
  });
});
