import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XLSX_MIME, type DeliveryMode, type DeliveryResult } from '../db/fileDelivery';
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
 * WO-155：資料集匯出選「Excel」。全部是程式組出的範例，不碰真稿或 .db。
 * 重點：產出單一 .xlsx、交付沿用同一條、needs-gesture 重試同一份、成功後什麼都不記。
 */

const NOW = new Date(2026, 11, 4, 19, 5);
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
    request: { projectId: PROJECT_ID, format: 'xlsx', scope: 'all', ...request },
    getState: () => state,
    busy: { current: false },
    deliver,
    now: () => NOW,
    ...options,
  });
  return { outcome, calls };
}

describe('WO-155 匯出資料集（Excel）：store', () => {
  it('整份：交付一個 .xlsx，檔名與 MIME 正確，內容是可解開的活頁簿，不含隱藏分類與最近刪除', async () => {
    const { outcome, calls } = await exportOnce(datasetState());
    expect(outcome).toEqual({ kind: 'delivered', via: 'shared' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.mode).toBe('auto');
    const { file } = calls[0]!;
    expect(file.name).toBe('霧港範例_資料集_20261204-1905.xlsx');
    expect(file.type).toBe(XLSX_MIME);
    expect(XLSX_MIME).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    expect(Object.keys(files)).toContain('xl/workbook.xml');
    const text = Object.values(files)
      .map((data) => new TextDecoder().decode(data))
      .join('\n');
    expect(text).toContain('沈雨晴');
    expect(text).not.toContain(HIDDEN_CARD_TITLE);
    expect(text).not.toContain(DELETED_CARD_TITLE);
  });

  it('自選：一個分類檔名帶分類名，兩個以上帶「自選分類」；只出被選的工作表', async () => {
    const one = await exportOnce(datasetState(), { scope: 'selected', selected: new Set(['character']) });
    expect(one.calls[0]!.file.name).toBe('霧港範例_資料集_角色_20261204-1905.xlsx');
    const workbook = new TextDecoder().decode(unzipSync(new Uint8Array(await one.calls[0]!.file.arrayBuffer()))['xl/workbook.xml']!);
    expect([...workbook.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1])).toEqual(['角色']);
    const two = await exportOnce(datasetState(), { scope: 'selected', selected: new Set(['world', 'timeline']) });
    expect(two.calls[0]!.file.name).toBe('霧港範例_資料集_自選分類_20261204-1905.xlsx');
  });

  it('選 Word、網頁的檔名不變', async () => {
    const word = await exportOnce(datasetState(), { format: 'word' });
    expect(word.calls[0]!.file.name).toBe('霧港範例_資料集_20261204-1905.docx');
    const wiki = await exportOnce(datasetState(), { format: 'wiki' });
    expect(wiki.calls[0]!.file.name).toBe('霧港範例_資料集_20261204-1905.html');
  });

  it('沒有活卡：回 empty、不交付空檔', async () => {
    const { outcome, calls } = await exportOnce(datasetState([]));
    expect(outcome).toEqual({ kind: 'empty' });
    expect(calls).toHaveLength(0);
  });

  it('needs-gesture：再按「儲存檔案」交付的是同一份已備妥的檔（download 模式，不重新產生）', async () => {
    const first = await exportOnce(datasetState(), {}, ['needs-gesture']);
    expect(first.outcome.kind).toBe('needs-gesture');
    if (first.outcome.kind !== 'needs-gesture') return;
    const prepared = first.outcome.prepared;
    expect(prepared.file.name.endsWith('.xlsx')).toBe(true);
    const buildXlsx = vi.fn(() => new Uint8Array());
    const second = await exportOnce(datasetState(), {}, ['downloaded'], { prepared, buildXlsx });
    expect(second.outcome).toEqual({ kind: 'delivered', via: 'downloaded' });
    expect(second.calls[0]!.file).toBe(prepared.file);
    expect(second.calls[0]!.mode).toBe('download');
    expect(buildXlsx).not.toHaveBeenCalled();
  });

  it('使用者取消分享不算失敗；產生或交付出錯回 failed，不交付', async () => {
    expect((await exportOnce(datasetState(), {}, ['cancelled'])).outcome).toEqual({ kind: 'cancelled' });
    expect((await exportOnce(datasetState(), {}, [new Error('boom')])).outcome).toEqual({ kind: 'failed' });
    const broken = await exportOnce(datasetState(), {}, ['shared'], {
      buildXlsx: () => {
        throw new Error('boom');
      },
    });
    expect(broken.outcome).toEqual({ kind: 'failed' });
    expect(broken.calls).toHaveLength(0);
  });

  it('成功後什麼都不記：不寫 localStorage、狀態沒被改（沒有匯出事件、lastExportMs、lastProjectSaveMs）', async () => {
    const state = datasetState();
    const before = JSON.stringify(state);
    await exportOnce(state);
    expect(store.data.size).toBe(0);
    expect(JSON.stringify(state)).toBe(before);
  });
});
