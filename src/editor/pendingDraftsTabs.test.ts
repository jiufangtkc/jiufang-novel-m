import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChapterNode } from '../data/demo';
import type { KeyValueStore } from '../domain/outline';

/**
 * WO-158 第 1 段：兩個分頁同時開同一本稿，各分頁整本存成功後只清自己的離章備份。
 * 每次 import 一份新的 pendingDrafts 模組＝一個分頁（各有自己的 session 與序號），共用同一個本機儲存。
 */
const KEY = 'p-1001';
const OTHER = 'p-2002';

type Tab = typeof import('./pendingDrafts');

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  } satisfies KeyValueStore & { data: Map<string, string>; removeItem(key: string): void };
}

async function openTab(): Promise<Tab> {
  vi.resetModules();
  return import('./pendingDrafts');
}

const tree = (): ChapterNode[] => [
  { id: 'chA', type: 'file', title: 'A', content: '【範例】A舊' } as ChapterNode,
  { id: 'chB', type: 'file', title: 'B', content: '【範例】B舊' } as ChapterNode,
];

let store: ReturnType<typeof memoryStore>;
beforeEach(() => {
  store = memoryStore();
});

const chaptersOf = (tab: Tab, projectId = KEY) =>
  tab
    .loadPendingDrafts(store)
    .filter((item) => item.projectId === projectId)
    .map((item) => item.chapterId)
    .sort();

describe('WO-158：兩個分頁只清自己的離章備份', () => {
  it('甲整本存成功後，乙較新的備份還在；乙自己存成功後才清乙自己的', async () => {
    const tabA = await openTab();
    const tabB = await openTab();
    tabA.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】甲留下的' });
    tabB.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chB', text: '【範例】乙較新的' });

    // 甲開始寫整本，成功。
    const startA = tabA.currentDraftSeq();
    tabA.clearCoveredDrafts(store, KEY, startA);
    expect(chaptersOf(tabA)).toEqual(['chB']);
    expect(tabA.loadPendingDrafts(store)[0]?.text).toBe('【範例】乙較新的');

    // 乙之後自己寫整本成功，才清自己的。
    tabB.clearCoveredDrafts(store, KEY, tabB.currentDraftSeq());
    expect(chaptersOf(tabB)).toEqual([]);
  });

  it('寫入開始之後才留下的副本，成功時也不清', async () => {
    const tabA = await openTab();
    tabA.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】第一版' });
    const start = tabA.currentDraftSeq();
    tabA.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chB', text: '【範例】寫入途中才留下' });
    tabA.clearCoveredDrafts(store, KEY, start);
    expect(chaptersOf(tabA)).toEqual(['chB']);
  });

  it('上次留下、這次啟動已套回的舊副本，本分頁存成功後會被清；其他稿的副本不動', async () => {
    const lastRun = await openTab();
    lastRun.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】上次留下的' });
    lastRun.rememberPendingDraft(store, { projectId: OTHER, chapterId: 'chA', text: '【範例】別本的' });

    const thisRun = await openTab();
    const pending = thisRun.loadPendingDrafts(store);
    const applied = thisRun.draftsAppliedTo(tree(), pending, KEY);
    expect(applied.map((item) => item.chapterId)).toEqual(['chA']);
    thisRun.noteAppliedPendingDrafts(applied);

    thisRun.clearCoveredDrafts(store, KEY, thisRun.currentDraftSeq());
    expect(chaptersOf(thisRun, KEY)).toEqual([]);
    expect(chaptersOf(thisRun, OTHER)).toEqual(['chA']);
  });

  it('啟動時套回的舊副本，之後被別的分頁換成新副本，就不算已套回、不清', async () => {
    const lastRun = await openTab();
    lastRun.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】上次留下的' });

    const tabA = await openTab();
    tabA.noteAppliedPendingDrafts(tabA.draftsAppliedTo(tree(), tabA.loadPendingDrafts(store), KEY));

    // 乙分頁在同一章寫了新的副本（取代舊的）。
    const tabB = await openTab();
    tabB.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】乙新寫的' });

    tabA.clearCoveredDrafts(store, KEY, tabA.currentDraftSeq());
    const left = tabA.loadPendingDrafts(store);
    expect(left).toHaveLength(1);
    expect(left[0]?.text).toBe('【範例】乙新寫的');
  });

  it('啟動時沒套回的副本（章已不存在、或沒記下來）不會被別人清掉', async () => {
    const lastRun = await openTab();
    lastRun.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chGone', text: '【範例】找不到章' });
    const thisRun = await openTab();
    expect(thisRun.draftsAppliedTo(tree(), thisRun.loadPendingDrafts(store), KEY)).toEqual([]);
    thisRun.clearCoveredDrafts(store, KEY, thisRun.currentDraftSeq());
    expect(chaptersOf(thisRun)).toEqual(['chGone']);
  });

  it('舊版留下的副本（沒有 at 欄位）照樣讀得回來，也照樣能被套回後清掉', async () => {
    store.setItem(
      'jiufang-novel-m.pending-drafts.v1',
      JSON.stringify([{ projectId: KEY, chapterId: 'chA', text: '【範例】舊版副本', session: 'old-run', seq: 3 }]),
    );
    const tab = await openTab();
    const pending = tab.loadPendingDrafts(store);
    expect(pending).toHaveLength(1);
    tab.noteAppliedPendingDrafts(tab.draftsAppliedTo(tree(), pending, KEY));
    tab.clearCoveredDrafts(store, KEY, tab.currentDraftSeq());
    expect(tab.loadPendingDrafts(store)).toEqual([]);
  });
});

describe('WO-158：刪稿時清離章備份', () => {
  it('只清指定代號的項目，其他稿原樣保留；全清空時沿用既有寫法（空字串）', async () => {
    const tab = await openTab();
    tab.rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】甲稿' });
    tab.rememberPendingDraft(store, { projectId: 'file-9', chapterId: 'chA', text: '【範例】甲稿（檔案代號）' });
    tab.rememberPendingDraft(store, { projectId: OTHER, chapterId: 'chA', text: '【範例】乙稿' });
    tab.removePendingDraftsOf(store, [KEY, 'file-9']);
    expect(tab.loadPendingDrafts(store).map((item) => item.projectId)).toEqual([OTHER]);
    tab.removePendingDraftsOf(store, [OTHER]);
    expect(store.getItem('jiufang-novel-m.pending-drafts.v1')).toBe('');
  });
});
