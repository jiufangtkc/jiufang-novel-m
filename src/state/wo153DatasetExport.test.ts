import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOCX_MIME, type DeliveryMode, type DeliveryResult } from '../db/fileDelivery';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import { datasetDocxBytes } from '../domain/datasetDocx';
import { docxParagraphs, fakeBookNodes, unzip } from '../domain/testing/wo103FakeBook';
import {
  DATASET_BOOK_TITLE,
  DATASET_CATEGORIES_META,
  DATASET_CATEGORY_ORDER,
  DATASET_EMPTY_CATEGORY,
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
  type PreparedDataset,
  type SampleState,
} from './sampleStore';

/**
 * WO-153：資料集匯出的 store 動作。全部是程式組出的範例，不碰真稿或 .db。
 * 重點：只讀活著的卡、交付規則比照正文匯出、成功後什麼都不記（不寫匯出事件、不動存檔時間、不寫 .db）。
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

function datasetState(options: { cards?: ReturnType<typeof datasetFixtureCards> } = {}): SampleState {
  let state = createState(NOW);
  state = reduce(state, { type: 'add-project', id: PROJECT_ID, title: DATASET_BOOK_TITLE, shape: 'novel', startedMs: NOW.getTime() });
  state = reduce(state, { type: 'set-nodes', projectId: PROJECT_ID, nodes: fakeBookNodes() });
  state = reduce(state, { type: 'set-cards', projectId: PROJECT_ID, cards: options.cards ?? datasetFixtureCards() });
  state = reduce(state, {
    type: 'set-card-categories',
    projectId: PROJECT_ID,
    categoryOrder: DATASET_CATEGORY_ORDER,
    categoriesMeta: DATASET_CATEGORIES_META,
  });
  return state;
}

function deliverer(result: DeliveryResult | Error = 'shared') {
  const calls: Array<{ file: File; mode?: DeliveryMode }> = [];
  const deliver = async (file: File, mode?: DeliveryMode): Promise<DeliveryResult> => {
    calls.push({ file, mode });
    if (result instanceof Error) throw result;
    return result;
  };
  return { deliver, calls };
}

async function exportOnce(
  state: SampleState,
  request: Partial<DatasetExportRequest> = {},
  options: Partial<Parameters<typeof runDatasetExport>[0]> = {},
): Promise<{ outcome: DatasetExportOutcome; calls: Array<{ file: File; mode?: DeliveryMode }> }> {
  const { deliver, calls } = deliverer();
  const outcome = await runDatasetExport({
    request: { projectId: PROJECT_ID, scope: 'all', ...request },
    getState: () => state,
    busy: { current: false },
    deliver,
    now: () => NOW,
    ...options,
  });
  return { outcome, calls };
}

async function documentOf(file: File) {
  const files = unzip(new Uint8Array(await file.arrayBuffer()));
  const documentXml = new TextDecoder().decode(files.get('word/document.xml')!);
  return { documentXml, paragraphs: docxParagraphs(documentXml) };
}

describe('WO-153 匯出資料集：內容與檔名', () => {
  it('整份：交付一個 Word 檔，檔名「書名_資料集_時間戳.docx」，內容含活卡、不含隱藏分類與最近刪除', async () => {
    const { outcome, calls } = await exportOnce(datasetState());
    expect(outcome).toEqual({ kind: 'delivered', via: 'shared' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.mode).toBe('auto');
    const { file } = calls[0]!;
    expect(file.name).toBe('霧港範例_資料集_20261204-1401.docx');
    expect(file.type).toBe(DOCX_MIME);
    const { documentXml, paragraphs } = await documentOf(file);
    const texts = paragraphs.map((p) => p.text);
    expect(texts.slice(0, 3)).toEqual([DATASET_BOOK_TITLE, '資料集', '2026年12月4日']);
    for (const wanted of ['本書綱要', '角色', '沈雨晴', '隨身物品', '哨子', '世界觀', '時間軸', '燈塔熄滅', '靈感', '點子一']) {
      expect(texts).toContain(wanted);
    }
    expect(texts).not.toContain('空分類');
    expect(documentXml).not.toContain(HIDDEN_CARD_TITLE);
    expect(documentXml).not.toContain(DELETED_CARD_TITLE);
  });

  it('只選一個分類：只有該分類（含子卡），檔名帶分類名；選兩個以上：檔名帶「自選分類」', async () => {
    const one = await exportOnce(datasetState(), { scope: 'selected', selected: new Set(['character']) });
    const file = one.calls[0]!.file;
    expect(file.name).toBe('霧港範例_資料集_角色_20261204-1401.docx');
    const texts = (await documentOf(file)).paragraphs.map((p) => p.text);
    expect(texts).toContain('隨身物品');
    expect(texts).not.toContain('世界觀');
    expect(texts).not.toContain('燈塔熄滅');

    const two = await exportOnce(datasetState(), { scope: 'selected', selected: new Set(['world', 'timeline']) });
    expect(two.calls[0]!.file.name).toBe('霧港範例_資料集_自選分類_20261204-1401.docx');
    const twoTexts = (await documentOf(two.calls[0]!.file)).paragraphs.map((p) => p.text);
    expect(twoTexts).toContain('燈塔熄滅');
    expect(twoTexts).not.toContain('沈雨晴');
  });

  it('在 App 裡刪掉的卡（進了最近刪除）不會出現在 Word 裡；活卡照樣輸出', async () => {
    const state = reduce(datasetState(), { type: 'delete-card', projectId: PROJECT_ID, cardId: 'ch-3' });
    const { calls } = await exportOnce(state);
    const texts = (await documentOf(calls[0]!.file)).paragraphs.map((p) => p.text);
    expect(texts).not.toContain('陳舟');
    expect(texts).toContain('沈雨晴');
  });

  it('空分類不出大標題；整份沒有任何活卡時不交付空檔', async () => {
    const onlyEmpty = await exportOnce(datasetState(), { scope: 'selected', selected: new Set([DATASET_EMPTY_CATEGORY]) });
    expect(onlyEmpty.outcome).toEqual({ kind: 'empty' });
    expect(onlyEmpty.calls).toHaveLength(0);
    const none = await exportOnce(datasetState({ cards: [] }));
    expect(none.outcome).toEqual({ kind: 'empty' });
    expect(none.calls).toHaveLength(0);
    const hiddenOnly = await exportOnce(datasetState({ cards: datasetFixtureCards().filter((item) => item.category === 'ai_chat') }));
    expect(hiddenOnly.outcome).toEqual({ kind: 'empty' });
    expect(hiddenOnly.calls).toHaveLength(0);
    const selectedNothing = await exportOnce(datasetState(), { scope: 'selected', selected: new Set() });
    expect(selectedNothing.outcome).toEqual({ kind: 'empty' });
  });

  it('找不到這份稿子時回失敗，不交付', async () => {
    const { outcome, calls } = await exportOnce(datasetState(), { projectId: 'p-不存在' });
    expect(outcome).toEqual({ kind: 'failed' });
    expect(calls).toHaveLength(0);
  });
});

describe('WO-153 匯出資料集：交付規則（比照正文匯出）', () => {
  it('取消分享（cancelled）不當失敗，也不記成已交付', async () => {
    const { deliver, calls } = deliverer('cancelled');
    const outcome = await runDatasetExport({
      request: { projectId: PROJECT_ID, scope: 'all' },
      getState: () => datasetState(),
      busy: { current: false },
      deliver,
      now: () => NOW,
    });
    expect(outcome).toEqual({ kind: 'cancelled' });
    expect(calls).toHaveLength(1);
  });

  it('電腦直接下載回 downloaded', async () => {
    const { deliver } = deliverer('downloaded');
    const outcome = await runDatasetExport({
      request: { projectId: PROJECT_ID, scope: 'all' },
      getState: () => datasetState(),
      busy: { current: false },
      deliver,
      now: () => NOW,
    });
    expect(outcome).toEqual({ kind: 'delivered', via: 'downloaded' });
  });

  it('手勢失效：回 needs-gesture 與已備妥的檔；再按「儲存檔案」交付同一份檔、改用下載、不重新產生；交付過就不再重複', async () => {
    const build = vi.fn(datasetDocxBytes);
    const first = deliverer('needs-gesture');
    const state = datasetState();
    const busy = { current: false };
    const outcome = await runDatasetExport({
      request: { projectId: PROJECT_ID, scope: 'all' },
      getState: () => state,
      busy,
      deliver: first.deliver,
      now: () => NOW,
      buildDocx: build,
    });
    expect(outcome.kind).toBe('needs-gesture');
    const prepared = (outcome as { prepared: PreparedDataset }).prepared;
    expect(prepared.file.name).toBe('霧港範例_資料集_20261204-1401.docx');
    expect(build).toHaveBeenCalledTimes(1);
    expect(busy.current).toBe(false);

    const retry = deliverer('downloaded');
    const second = await runDatasetExport({
      request: { projectId: PROJECT_ID, scope: 'all' },
      getState: () => state,
      busy,
      deliver: retry.deliver,
      now: () => NOW,
      buildDocx: build,
      prepared,
    });
    expect(second).toEqual({ kind: 'delivered', via: 'downloaded' });
    expect(build).toHaveBeenCalledTimes(1);
    expect(retry.calls).toHaveLength(1);
    expect(retry.calls[0]!.file).toBe(prepared.file);
    expect(retry.calls[0]!.mode).toBe('download');

    const again = await runDatasetExport({
      request: { projectId: PROJECT_ID, scope: 'all' },
      getState: () => state,
      busy,
      deliver: retry.deliver,
      prepared,
    });
    expect(again).toEqual({ kind: 'busy' });
    expect(retry.calls).toHaveLength(1);
  });

  it('產生失敗或交付拋錯都回 failed，並放開忙碌鎖', async () => {
    const busy = { current: false };
    const buildFail = await runDatasetExport({
      request: { projectId: PROJECT_ID, scope: 'all' },
      getState: () => datasetState(),
      busy,
      deliver: deliverer().deliver,
      buildDocx: async () => {
        throw new Error('模擬產生失敗');
      },
    });
    expect(buildFail).toEqual({ kind: 'failed' });
    expect(busy.current).toBe(false);
    const deliverFail = await runDatasetExport({
      request: { projectId: PROJECT_ID, scope: 'all' },
      getState: () => datasetState(),
      busy,
      deliver: deliverer(new Error('模擬裝置不能分享')).deliver,
      now: () => NOW,
    });
    expect(deliverFail).toEqual({ kind: 'failed' });
    expect(busy.current).toBe(false);
  });

  it('忙碌鎖：處理中再按一次回 busy，不會交付兩份', async () => {
    const state = datasetState();
    const busy = { current: false };
    const { deliver, calls } = deliverer();
    const firstRun = runDatasetExport({ request: { projectId: PROJECT_ID, scope: 'all' }, getState: () => state, busy, deliver, now: () => NOW });
    const secondRun = await runDatasetExport({ request: { projectId: PROJECT_ID, scope: 'all' }, getState: () => state, busy, deliver, now: () => NOW });
    expect(secondRun).toEqual({ kind: 'busy' });
    expect((await firstRun).kind).toBe('delivered');
    expect(calls).toHaveLength(1);
    expect(busy.current).toBe(false);
  });

  it('畫面已關閉或使用者取消（isCancelled）：不交付', async () => {
    const { outcome, calls } = await exportOnce(datasetState(), {}, { isCancelled: () => true });
    expect(outcome).toEqual({ kind: 'cancelled' });
    expect(calls).toHaveLength(0);
  });
});

describe('WO-153 匯出資料集：不寫任何紀錄', () => {
  it('交付成功後：狀態沒有被改、匯出事件沒有新增、lastExportMs／lastProjectSaveMs 沒動、本機儲存沒有被寫入、schema 仍是 14', async () => {
    const state = datasetState();
    const before = structuredClone({ exportEvents: state.exportEvents, importEvents: state.importEvents, saveMeta: state.saveMeta });
    const keysBefore = [...store.data.keys()];
    const { outcome } = await exportOnce(state);
    expect(outcome.kind).toBe('delivered');
    expect({ exportEvents: state.exportEvents, importEvents: state.importEvents, saveMeta: state.saveMeta }).toEqual(before);
    expect(state.saveMeta[PROJECT_ID]?.lastExportMs ?? null).toBeNull();
    expect(state.saveMeta[PROJECT_ID]?.lastProjectSaveMs ?? null).toBeNull();
    expect([...store.data.keys()]).toEqual(keysBefore);
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
  });

  it('資料集匯出的程式碼區段沒有碰正文匯出的計次、事件、快照與存檔紀錄', () => {
    const source = readFileSync(new URL('./sampleStore.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('/** WO-153：一次匯出資料集的要求');
    const end = source.indexOf('export interface BackgroundAutoSaveDeps');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = source.slice(start, end);
    for (const forbidden of [
      'recordFullTextExport',
      'deliverAndRecordExport',
      'set-export-events',
      'record-export',
      'record-project-save',
      'snapshotManuscript',
      'writeExportEvents',
      'dispatch(',
      'deletedCards',
      'readLiveDraftFromEditor',
    ]) {
      expect(block).not.toContain(forbidden);
    }
    // 提供給畫面的動作也不帶 dispatch／store
    const action = source.slice(source.indexOf('exportDataset: (request, options) =>'), source.indexOf('stashDraft: async () =>'));
    expect(action).toContain('runDatasetExport');
    expect(action).not.toContain('dispatch');
    expect(action).not.toContain('store:');
  });
});
