import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  BOOK_IMPORT_UNREADABLE,
  EDITOR_PASTE_BLOCKED_TOAST,
  IMPORT_TEXT_UNREADABLE,
  bookImportDone,
  bookImportUndone,
  statsImportedManyLine,
  statsImportedOnLine,
} from '../copy/userFacing';
import type { ChapterNode } from '../data/demo';
import { findPlaceOption, singleSeparateOption } from '../domain/bookImport';
import { writingDayKey } from '../domain/dailyGoal';
import { writingOrder } from '../domain/chapterOps';
import type { KeyValueStore } from '../domain/outline';
import { readBookBytes } from '../db/library';
import { readTransferData } from '../db/transferMeta';
import { openMemoryDb } from '../db/wasmDb';
import { LayoutProvider } from '../layout';
import { StatsScreen } from '../screens/StatsScreen';
import {
  IMPORT_EVENTS_KEY,
  countImportEvents,
  lastImportDayKey,
  readImportEvents,
  statsImportLineOf,
} from './importEvents';
import {
  BOOK_IMPORT_UNDO_MS,
  commitBookImport,
  createState,
  manuscriptBytesOn,
  manuscriptSnapshotParts,
  prepareTextImport,
  previewTextImport,
  projectImportEventsOf,
  reduce,
  runTextImport,
  SampleProvider,
  settleBookImport,
  settleBookImportOnEdit,
  runBookImport,
  stateWithSettledImport,
  undoBookImportNow,
  wholeTextImportChapters,
  type Action,
  type SampleState,
} from './sampleStore';

/**
 * WO-170 書內匯入：資料層與複原／次數的證明。只用【範例】假稿與記憶體假儲存，不碰真稿子或真 .db。
 */

const NOW = new Date('2026-12-17T05:00:00Z'); // 臺北 2026-12-17 13:00
const utf8 = (text: string) => new TextEncoder().encode(text);
const BOOK = 'wo170-book';

class MemoryStore implements KeyValueStore {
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

const file = (id: string, title: string, children?: ChapterNode[]): ChapterNode => ({
  id,
  type: 'file',
  title,
  progress: 'Draft',
  content: `【範例】${title}的正文`,
  expanded: true,
  ...(children ? { children } : {}),
});
const scene = (id: string, title: string): ChapterNode => ({ id, type: 'scene', title, content: `【範例】${title}` });
const volume = (id: string, title: string, children: ChapterNode[]): ChapterNode => ({
  id,
  type: 'folder',
  title,
  expanded: true,
  children,
});

const novelNodes = (): ChapterNode[] => [
  volume('v1', '第一卷　霧港', [
    file('c1', '第一章　末班車', [scene('s1', '第一幕　月台'), scene('s2', '第二幕　賣花的孩子')]),
    file('c2', '第二章　雨夜的狐狸'),
  ]),
  volume('v2', '第二卷　燈塔', [file('c3', '第三章　燈塔的信'), file('c4', '第四章　潮聲')]),
];

function bookState(shape: 'novel' | 'single', nodes: ChapterNode[]): SampleState {
  let state = createState(NOW);
  state = reduce(state, { type: 'add-project', id: BOOK, title: '【範例】月台上的狐狸', shape });
  state = reduce(state, { type: 'set-nodes', projectId: BOOK, nodes });
  // set-nodes 會把單篇多章升成長篇；測試明確指定起始形狀
  return {
    ...state,
    projects: state.projects.map((item) => (item.id === BOOK ? { ...item, shape, nodes } : item)),
  };
}

const IMPORT_TEXT = '序章　霧裡的燈\n【範例】霧散了以後。\n第一章　來信\n【範例】信在抽屜裡放了三年。\n第二章　回信\n【範例】回信寫了一半。';

interface Harness {
  state: SampleState;
  actions: Action[];
}

function harness(state: SampleState): Harness {
  const h: Harness = { state, actions: [] };
  return h;
}

function runImport(
  h: Harness,
  mode: Parameters<typeof commitBookImport>[0]['mode'],
  options: { at?: Date; eventId?: string } = {},
) {
  return commitBookImport({
    projectId: BOOK,
    mode,
    getState: () => h.state,
    dispatch: (action) => {
      h.actions.push(action);
      h.state = reduce(h.state, action);
    },
    store,
    now: () => options.at ?? NOW,
    newEventId: () => options.eventId ?? `imp-test-${(options.at ?? NOW).getTime()}`,
  });
}

function chaptersOf(text: string = IMPORT_TEXT) {
  return wholeTextImportChapters(text);
}

async function splitChapters(text: string = IMPORT_TEXT) {
  return (await previewTextImport(text, '')).chapters;
}

const project = (h: Harness) => h.state.projects.find((item) => item.id === BOOK)!;
const fileIds = (h: Harness) => writingOrder(project(h).nodes).filter((node) => node.type === 'file').map((node) => node.id);
const todayWords = (h: Harness) => h.state.goalById[BOOK]?.open?.wordCount ?? 0;

function undo(h: Harness) {
  return undoBookImportNow({
    projectId: BOOK,
    getState: () => h.state,
    dispatch: (action) => {
      h.state = reduce(h.state, action);
    },
    store,
  });
}
function settle(h: Harness, startedAt?: number) {
  return settleBookImport({
    getState: () => h.state,
    dispatch: (action) => {
      h.state = reduce(h.state, action);
    },
    store,
    startedAt,
  });
}

describe('WO-170 長篇書內匯入：各位置、完成提示、形狀', () => {
  const cases: Array<[string, string, (nodes: ChapterNode[]) => string[], string]> = [
    ['全書最後面', 'end', (nodes) => nodes[1]!.children!.map((node) => node.id), '全書最後面'],
    ['最上層最前面', 'top-start', (nodes) => nodes.map((node) => node.id), '最上層最前面'],
    ['第一卷最前面', 'volume-start:v1', (nodes) => nodes[0]!.children!.map((node) => node.id), '第一卷　霧港最前面'],
    ['第一章後面', 'after:c1', (nodes) => nodes[0]!.children!.map((node) => node.id), '『第一章　末班車』後面'],
    ['第一卷最後面', 'volume-end:v1', (nodes) => nodes[0]!.children!.map((node) => node.id), '第一卷　霧港最後面'],
  ];

  it.each(cases)('%s：章放對位置、完成提示寫出位置、書仍是長篇', async (_label, key, childrenOf, doneLabel) => {
    const h = harness(bookState('novel', novelNodes()));
    const chapters = await splitChapters();
    expect(chapters.length).toBe(3);
    const option = findPlaceOption(project(h).nodes, key)!;
    const outcome = runImport(h, { kind: 'chapters', chapters, place: option });
    expect(outcome.kind).toBe('imported');
    if (outcome.kind !== 'imported') return;
    expect(outcome.count).toBe(3);
    expect(outcome.doneText).toBe(bookImportDone(3, doneLabel));
    expect(outcome.doneText).toBe(`已匯入 3 章，放在${doneLabel}`);
    const added = h.state.bookImportUndo!.chapterIds;
    expect(added).toHaveLength(3);
    expect(outcome.firstChapterId).toBe(added[0]);
    expect(childrenOf(project(h).nodes)).toEqual(expect.arrayContaining(added));
    expect(project(h).shape).toBe('novel');
    // 匯入的章標題與內容照分章結果
    const first = writingOrder(project(h).nodes).find((node) => node.id === added[0])!;
    expect(first.title).toBe(chapters[0]!.title);
    expect(first.content).toBe(chapters[0]!.content);
  });

  it('全書最後面：三章依序接在最後一卷最後', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const ids = project(h).nodes[1]!.children!.map((node) => node.id);
    expect(ids.slice(0, 2)).toEqual(['c3', 'c4']);
    expect(ids).toHaveLength(5);
  });

  it('不插在幕中間：插在有兩幕的第一章後面，兩幕仍在第一章裡，新章是第一章的鄰居', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'after:c1')! });
    const volume1 = project(h).nodes[0]!;
    expect(volume1.children![0]!.id).toBe('c1');
    expect(volume1.children![0]!.children!.map((node) => node.id)).toEqual(['s1', 's2']);
    expect(volume1.children![1]!.id).toBe(h.state.bookImportUndo!.chapterIds[0]);
    expect(volume1.children![4]!.id).toBe('c2');
  });

  it('沒有分卷的書：最前面與各章後面', async () => {
    const flat = [file('c1', '第一章　末班車', [scene('s1', '第一幕　月台')]), file('c2', '第二章　雨夜的狐狸')];
    const start = harness(bookState('novel', flat));
    runImport(start, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(flat, 'top-start')! });
    expect(project(start).nodes.slice(3).map((node) => node.id)).toEqual(['c1', 'c2']);
    expect(project(start).nodes.slice(0, 3).map((node) => node.id)).toEqual(start.state.bookImportUndo!.chapterIds);
    const mid = harness(bookState('novel', flat));
    const outcome = runImport(mid, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(flat, 'after:c1')! });
    expect(outcome.kind === 'imported' && outcome.doneText).toBe('已匯入 3 章，放在『第一章　末班車』後面');
    expect(project(mid).nodes.map((node) => node.id)).toEqual(['c1', ...mid.state.bookImportUndo!.chapterIds, 'c2']);
  });

  it('放進收合的卷：把那一卷展開，新章看得到；復原只拿掉新章', async () => {
    const collapsed = novelNodes().map((node) => (node.id === 'v2' ? { ...node, expanded: false } : node));
    const h = harness(bookState('novel', collapsed));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'volume-end:v2')! });
    expect(project(h).nodes[1]!.expanded).not.toBe(false);
    undo(h);
    expect(project(h).nodes[1]!.children!.map((node) => node.id)).toEqual(['c3', 'c4']);
  });

  it('找不到位置（目錄在選位置之後被改掉）：不匯入、不留復原紀錄', async () => {
    const h = harness(bookState('novel', novelNodes()));
    const option = findPlaceOption(project(h).nodes, 'after:c2')!;
    h.state = reduce(h.state, { type: 'set-nodes', projectId: BOOK, nodes: [file('x', '另一章')] });
    const before = h.state;
    const outcome = runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: option });
    expect(outcome).toEqual({ kind: 'missing' });
    expect(h.state).toBe(before);
    expect(h.state.bookImportUndo).toBeUndefined();
  });
});

describe('WO-170 空白書', () => {
  it('匯入單章：維持單篇；位置條字句、完成提示不寫位置', () => {
    const h = harness(bookState('single', []));
    const outcome = runImport(h, { kind: 'chapters', chapters: chaptersOf('【範例】一整篇'), place: null });
    expect(outcome.kind === 'imported' && outcome.doneText).toBe('已匯入 1 章');
    expect(project(h).shape).toBe('single');
    expect(fileIds(h)).toHaveLength(1);
  });

  it('匯入多章：變長篇；復原後回到「還沒有章」而且回到單篇', async () => {
    const h = harness(bookState('single', []));
    const outcome = runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: null });
    expect(outcome.kind === 'imported' && outcome.doneText).toBe('已匯入 3 章');
    expect(project(h).shape).toBe('novel');
    undo(h);
    expect(project(h).nodes).toEqual([]);
    expect(project(h).shape).toBe('single');
    expect(h.state.toast).toBe(bookImportUndone(3));
  });

  it('空白書只匯入一章後復原：回到匯入前，提示「已復原，剛才匯入的 1 章已拿掉」', () => {
    const h = harness(bookState('single', []));
    runImport(h, { kind: 'chapters', chapters: chaptersOf('【範例】一整篇'), place: null });
    undo(h);
    expect(project(h).nodes).toEqual([]);
    expect(h.state.toast).toBe('已復原，剛才匯入的 1 章已拿掉');
  });
});

describe('WO-170 單篇', () => {
  const singleNodes = (): ChapterNode[] => [{ ...file('only', '【範例】月台上的狐狸'), content: '【範例】原本的內容' }];

  it('合併進同一篇：仍是單篇、沒有新章、文字接在最後、檔內章名照原樣留著、分隔線不進正文', () => {
    const h = harness(bookState('single', singleNodes()));
    const outcome = runImport(h, { kind: 'merge', text: IMPORT_TEXT });
    expect(outcome.kind === 'imported' && outcome.doneText).toBe('已匯入，接在這篇最後面');
    expect(project(h).shape).toBe('single');
    expect(fileIds(h)).toEqual(['only']);
    const content = project(h).nodes[0]!.content!;
    expect(content.startsWith('【範例】原本的內容')).toBe(true);
    expect(content.endsWith(IMPORT_TEXT)).toBe(true);
    expect(content).toContain('第一章　來信');
    expect(content).not.toContain('從這裡開始是匯入的文字');
  });

  it('合併後復原：拿掉剛接上的文字，不留殘字，提示「已復原，剛才匯入的文字已拿掉」', () => {
    const h = harness(bookState('single', singleNodes()));
    runImport(h, { kind: 'merge', text: IMPORT_TEXT });
    undo(h);
    expect(project(h).nodes[0]!.content).toBe('【範例】原本的內容');
    expect(project(h).shape).toBe('single');
    expect(h.state.toast).toBe('已復原，剛才匯入的文字已拿掉');
    expect(h.state.bookImportUndo).toBeNull();
  });

  it('另外放成新的章：變長篇、章在原篇後面；復原回到單篇', async () => {
    const h = harness(bookState('single', singleNodes()));
    const outcome = runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: singleSeparateOption('only') });
    expect(outcome.kind === 'imported' && outcome.doneText).toBe('已匯入 3 章，放在這篇後面');
    expect(project(h).shape).toBe('novel');
    expect(project(h).nodes.map((node) => node.id)[0]).toBe('only');
    expect(fileIds(h)).toHaveLength(4);
    undo(h);
    expect(project(h).shape).toBe('single');
    expect(project(h).nodes).toEqual(singleNodes());
  });

  it('單篇另外放成新的章、再按「不分章」：全文一章，仍會變成長篇（原篇＋新章兩章）', async () => {
    const h = harness(bookState('single', singleNodes()));
    runImport(h, { kind: 'chapters', chapters: chaptersOf(IMPORT_TEXT), place: singleSeparateOption('only') });
    expect(fileIds(h)).toHaveLength(2);
    expect(project(h).shape).toBe('novel');
    undo(h);
    expect(project(h).shape).toBe('single');
  });
});

describe('WO-170 匯入的字不算今日字數、不傳日日寫', () => {
  it('插入新章：今日字數與結算狀態、寫作紀錄都不動；之後打的字照算、匯入的字不算', async () => {
    const h = harness(bookState('novel', novelNodes()));
    // 先打幾個字，讓今天有字數
    h.state = reduce(h.state, { type: 'commit-text', projectId: BOOK, nodeId: 'c1', text: '【範例】第一章　末班車的正文加五個字' });
    const wordsBefore = todayWords(h);
    expect(wordsBefore).toBeGreaterThan(0);
    const goalBefore = h.state.goalById[BOOK];
    const logsBefore = h.state.logsById[BOOK];
    const logsNowBefore = h.state.logs;
    runImport(h, { kind: 'chapters', chapters: await splitChapters('【範例】' + '字'.repeat(5000)), place: findPlaceOption(project(h).nodes, 'end')! });
    expect(todayWords(h)).toBe(wordsBefore);
    expect(h.state.goalById[BOOK]).toBe(goalBefore);
    expect(h.state.logsById[BOOK]).toBe(logsBefore);
    expect(h.state.logs).toBe(logsNowBefore);
    // 復原也不動今日字數
    undo(h);
    expect(todayWords(h)).toBe(wordsBefore);
    expect(h.state.goalById[BOOK]).toBe(goalBefore);
  });

  it('單篇合併與復原：今日字數不動；合併之後再打的字只算新打的，不連同匯入的字', () => {
    const h = harness(bookState('single', [{ ...file('only', '單篇'), content: '【範例】原文' }]));
    const before = todayWords(h);
    runImport(h, { kind: 'merge', text: '字'.repeat(3000) });
    expect(todayWords(h)).toBe(before);
    expect(h.state.logsById[BOOK]?.some((row) => row.details) ?? false).toBe(false);
    const merged = project(h).nodes[0]!.content!;
    h.state = reduce(h.state, { type: 'commit-text', projectId: BOOK, nodeId: 'only', text: `${merged}新打五個字` });
    expect(h.state.logsById[BOOK]?.find((row) => row.details)?.details?.chapters).toEqual([
      { id: 'only', title: '單篇', words: 5 },
    ]);
    expect(todayWords(h) - before).toBeLessThan(20);
    expect(todayWords(h) - before).toBeGreaterThan(0);
    undo(h);
    expect(todayWords(h)).toBeLessThan(before + 20);
  });

  it('匯入只送出 book-import 一個動作：沒有打字流程（commit-text、note-large）的動作，也不碰日日寫', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    expect(h.actions.map((action) => action.type)).toEqual(['book-import']);
    for (const id of h.state.bookImportUndo!.chapterIds) expect(id).not.toContain('-dw-');
    const single = harness(bookState('single', [{ ...file('only', '單篇'), content: '【範例】原文' }]));
    runImport(single, { kind: 'merge', text: IMPORT_TEXT });
    expect(single.actions.map((action) => action.type)).toEqual(['book-import']);
  });
});

describe('WO-170 匯入次數：復原的那次不算（事件 10 秒內只留在記憶體）', () => {
  it('復原機會還在的 10 秒內，事件不在畫面次數、不在本機紀錄；結算後才進去', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const pending = h.state.bookImportUndo!;
    expect(pending.event).toEqual({ dayKey: writingDayKey(NOW, 0), atMs: NOW.getTime() });
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(0);
    expect(store.getItem(IMPORT_EVENTS_KEY)).toBeNull();
    expect(manuscriptSnapshotParts(h.state, project(h)).importEvents).toEqual({});
    expect(settle(h)).toBe(true);
    expect(h.state.bookImportUndo).toBeNull();
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(1);
    expect(readImportEvents(store).byProject[BOOK]).toEqual([pending.eventId]);
  });

  async function fileEventIds(bytes: Uint8Array): Promise<string[]> {
    const db = await openMemoryDb(bytes);
    try {
      const transfer = readTransferData(db.sql);
      return transfer.kind === 'ok' ? Object.keys(transfer.importEvents) : [];
    } finally {
      db.close();
    }
  }

  it('10 秒內另存／輸出 .db：檔裡有匯入的正文，就一定有那一次匯入的事件；之後不能再復原，次數不漏', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const pending = h.state.bookImportUndo!;
    const bytes = await manuscriptBytesOn(h.state, project(h), null);
    expect(await fileEventIds(bytes)).toEqual([pending.eventId]);
    // 重新打開：正文與次數一致
    const reopened = await readBookBytes('範例.db', bytes, 'reopen-a');
    expect(JSON.stringify(reopened.tree)).toContain(pending.chapterIds[0]!);
    expect(reopened.transfer.kind === 'ok' ? Object.keys(reopened.transfer.importEvents) : []).toEqual([pending.eventId]);
    // 存檔流程用的快照狀態：事件已結算、復原期結束
    const settled = stateWithSettledImport(h.state, BOOK);
    expect(settled.bookImportUndo).toBeNull();
    expect(countImportEvents(projectImportEventsOf(settled, BOOK))).toBe(1);
  });

  it('10 秒內自動存檔後重開：正文與次數一致；其他稿子的快照不受影響', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const other = stateWithSettledImport(h.state, 'another-book');
    expect(other).toBe(h.state);
    const snapshotState = stateWithSettledImport(h.state, BOOK);
    const bytes = await manuscriptBytesOn(snapshotState, project(h), null);
    const reopened = await readBookBytes('範例.db', bytes, 'reopen-b');
    expect(reopened.tree[1]!.children!.length).toBe(5);
    expect(Object.keys(reopened.transfer.kind === 'ok' ? reopened.transfer.importEvents : {})).toHaveLength(1);
  });

  it('按「復原」：整批拿乾淨就不計次；本機沒有、之後存的 .db 也沒有', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    undo(h);
    expect(settle(h)).toBe(false);
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(0);
    expect(store.getItem(IMPORT_EVENTS_KEY)).toBeNull();
    const bytes = await manuscriptBytesOn(h.state, project(h), null);
    expect(await fileEventIds(bytes)).toEqual([]);
    const reopened = await readBookBytes('範例.db', bytes, 'reopen-c');
    expect(JSON.stringify(reopened.tree)).not.toContain('imp');
  });

  it('已經有 1 次舊的匯入：再匯入一次又復原，次數仍是 1；存回 .db 重新打開仍是 1（舊檔相容）', async () => {
    let h = harness(bookState('novel', novelNodes()));
    // 先有一次已結算的匯入（舊的）
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! }, { eventId: 'imp-old' });
    settle(h);
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(1);
    const saved = await manuscriptBytesOn(h.state, project(h), null);
    // 再匯入一次（另一個時間）又復原
    const later = new Date(NOW.getTime() + 60_000);
    runImport(h, { kind: 'chapters', chapters: await splitChapters('【範例】另一份'), place: findPlaceOption(project(h).nodes, 'top-start')! }, { at: later, eventId: 'imp-new' });
    undo(h);
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(1);
    const resaved = await manuscriptBytesOn(h.state, project(h), saved);
    const reopened = await readBookBytes('範例.db', resaved, 'reopen-key-2');
    expect(reopened.transfer.kind).toBe('ok');
    const events = reopened.transfer.kind === 'ok' ? reopened.transfer.importEvents : {};
    expect(Object.keys(events)).toEqual(['imp-old']);
    h = harness(h.state);
  });

  it('同一份稿子匯入兩次都不復原：次數 2，最近一次是較晚那次', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! }, { eventId: 'imp-a' });
    // 第二次匯入會先結算第一次
    const later = new Date('2026-12-19T05:00:00Z');
    runImport(h, { kind: 'chapters', chapters: await splitChapters('【範例】第二份'), place: findPlaceOption(project(h).nodes, 'end')! }, { at: later, eventId: 'imp-b' });
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(1); // 第一次已結算，第二次還在 10 秒內
    settle(h);
    const events = projectImportEventsOf(h.state, BOOK);
    expect(countImportEvents(events)).toBe(2);
    expect(lastImportDayKey(events)).toBe(writingDayKey(later, 0));
    expect(statsImportLineOf(events)).toBe(`這份稿子從文字檔匯入過 2 次，最近一次是 2026 年 12 月 19 日。`);
  });

  it('時間戳記對不上（另一次匯入）不會被誤結算；離開頁面（不給時間戳記）當場結算', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    expect(settle(h, NOW.getTime() + 1)).toBe(false);
    expect(h.state.bookImportUndo).not.toBeNull();
    expect(settle(h)).toBe(true);
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(1);
  });

  it('本機寫不進去：結算仍把事件放進畫面次數（以記憶體為準），不丟錯、不漏', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    store.setItem = () => {
      throw new Error('QuotaExceeded');
    };
    expect(settle(h)).toBe(true);
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(1);
  });

  it('復原倒數是 10 秒', () => {
    expect(BOOK_IMPORT_UNDO_MS).toBe(10000);
  });

  it('稿子從裝置刪掉：待結算的匯入一起清掉', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    h.state = reduce(h.state, { type: 'remove-project', id: BOOK });
    expect(h.state.bookImportUndo).toBeNull();
  });
});

describe('WO-170 去看看之後仍可復原（10 秒不重算）', () => {
  it('按去看看只把提示改成「只留復原」，匯入的紀錄、倒數起點不變；之後仍能復原', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const before = h.state.bookImportUndo!;
    expect(before.viewed).toBe(false);
    h.state = reduce(h.state, { type: 'book-import-viewed', projectId: BOOK });
    const after = h.state.bookImportUndo!;
    expect(after.viewed).toBe(true);
    expect(after.startedAt).toBe(before.startedAt);
    expect(after.doneText).toBe(before.doneText);
    undo(h);
    expect(fileIds(h)).toEqual(['c1', 'c2', 'c3', 'c4']);
  });
});

describe('WO-170 統計頁句子', () => {
  const ev = (dayKey: string, atMs: number) => ({ dayKey, atMs });

  it('0 次不顯示；1 次維持原句；2 次以上寫次數與最近一次（atMs 最大那筆的 dayKey）', () => {
    expect(statsImportLineOf({})).toBeNull();
    expect(statsImportLineOf({ a: ev('2026-12-03', 1) })).toBe('這份稿子是 2026 年 12 月 3 日從文字檔匯入的。');
    expect(statsImportLineOf({ a: ev('2026-12-03', 1) })).toBe(statsImportedOnLine('2026-12-03'));
    const three = { a: ev('2026-12-03', 100), c: ev('2026-12-15', 300), b: ev('2026-12-10', 200) };
    expect(statsImportLineOf(three)).toBe('這份稿子從文字檔匯入過 3 次，最近一次是 2026 年 12 月 15 日。');
    // 列舉順序不影響
    expect(statsImportLineOf({ b: three.b, a: three.a, c: three.c })).toBe(statsImportLineOf(three));
    expect(lastImportDayKey(three)).toBe('2026-12-15');
    // atMs 一樣時取較大的 dayKey，與列舉順序無關
    expect(lastImportDayKey({ a: ev('2026-01-02', 5), b: ev('2026-01-03', 5) })).toBe('2026-01-03');
    expect(lastImportDayKey({ b: ev('2026-01-03', 5), a: ev('2026-01-02', 5) })).toBe('2026-01-03');
  });

  it('日期寫法：月日不補 0、不加星期；日期格式不對整行不顯示', () => {
    expect(statsImportedManyLine(2, '2026-01-05')).toBe('這份稿子從文字檔匯入過 2 次，最近一次是 2026 年 1 月 5 日。');
    expect(statsImportedManyLine(12, '2027-12-31')).toBe('這份稿子從文字檔匯入過 12 次，最近一次是 2027 年 12 月 31 日。');
    expect(statsImportedManyLine(2, '2026-13-01')).toBeNull();
    expect(statsImportedManyLine(2, 'x')).toBeNull();
    expect(statsImportLineOf({ a: ev('bad', 1), b: ev('bad', 2) })).toBeNull();
  });

  function renderStats(state: SampleState): string {
    return renderToStaticMarkup(
      createElement(
        SampleProvider,
        { initialState: { ...state, activeProjectId: BOOK } },
        createElement(
          LayoutProvider,
          { initialMode: 'phone-portrait' },
          createElement(
            MemoryRouter,
            { initialEntries: [`/p/${BOOK}/stats`] },
            createElement(Routes, null, createElement(Route, { path: '/p/:projectId/stats', element: createElement(StatsScreen) })),
          ),
        ),
      ),
    );
  }

  it('統計頁畫面：沒匯入過不顯示、1 次原句、2 次新句、復原後回到原樣', async () => {
    const h = harness(bookState('novel', novelNodes()));
    expect(renderStats(h.state)).not.toContain('stats-import-note');
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! }, { eventId: 'imp-1' });
    // 10 秒內還沒結算：畫面不顯示
    expect(renderStats(h.state)).not.toContain('stats-import-note');
    settle(h);
    expect(renderStats(h.state)).toContain('這份稿子是 2026 年 12 月 17 日從文字檔匯入的。');
    const later = new Date('2026-12-20T05:00:00Z');
    runImport(h, { kind: 'chapters', chapters: await splitChapters('【範例】再一份'), place: findPlaceOption(project(h).nodes, 'end')! }, { at: later, eventId: 'imp-2' });
    undo(h);
    // 復原的第二次不算：仍是 1 次的原句
    expect(renderStats(h.state)).toContain('這份稿子是 2026 年 12 月 17 日從文字檔匯入的。');
    runImport(h, { kind: 'chapters', chapters: await splitChapters('【範例】再一份'), place: findPlaceOption(project(h).nodes, 'end')! }, { at: later, eventId: 'imp-3' });
    settle(h);
    expect(renderStats(h.state)).toContain('這份稿子從文字檔匯入過 2 次，最近一次是 2026 年 12 月 20 日。');
  });
});

describe('WO-170 檔案讀取錯誤', () => {
  it('讀不出來：回 unreadable，沒有任何動作送出，稿子完全不變；新舊錯誤字句各自獨立', async () => {
    const h = harness(bookState('novel', novelNodes()));
    const before = h.state;
    for (const bytes of [new Uint8Array([0x80, 0x80, 0xff]), utf8('A\u0000B'), new Uint8Array([0xff, 0xfe, 0x41, 0x00])]) {
      expect(await prepareTextImport({ readBytes: async () => bytes })).toEqual({ kind: 'unreadable' });
    }
    expect(await prepareTextImport({ readBytes: async () => Promise.reject(new Error('NotReadableError')) })).toEqual({ kind: 'unreadable' });
    expect(h.state).toBe(before);
    expect(h.actions).toHaveLength(0);
    expect(BOOK_IMPORT_UNREADABLE).toBe('這個文字檔讀不出來。請換一個檔案，或把內容存成純文字檔（.txt）再試一次。');
    expect(BOOK_IMPORT_UNREADABLE).not.toMatch(/記事本|UTF/);
    // 首頁匯入的既有錯誤字串這次不改
    expect(IMPORT_TEXT_UNREADABLE).toBe('這個文字檔讀不出來，請另存成 UTF-8 文字檔後再試一次。');
  });
});

describe('WO-170 首頁匯入與貼上規則維持不變', () => {
  it('首頁匯入仍是開新稿子、事件當場計 1 次（不走 10 秒復原）', async () => {
    let current = createState(NOW);
    const outcome = await runTextImport({
      filename: '範例.txt',
      readBytes: async () => utf8(IMPORT_TEXT),
      getState: () => current,
      dispatch: (action) => {
        current = reduce(current, action);
      },
      store,
      busy: { current: false },
      yieldToUi: async () => undefined,
      localSpace: null,
    });
    expect(outcome.kind).toBe('imported');
    if (outcome.kind !== 'imported') return;
    expect(current.bookImportUndo ?? null).toBeNull();
    expect(countImportEvents(projectImportEventsOf(current, outcome.id))).toBe(1);
    expect(store.getItem(IMPORT_EVENTS_KEY)).not.toBeNull();
  });

  it('正文擋大段貼上的字句沒變', () => {
    expect(EDITOR_PASTE_BLOCKED_TOAST).toBe('匯入已經存在的稿子請用「匯入文字檔」，外部文字只能貼在資料卡片裡喔😊');
  });

  it('首頁匯入元件仍走原本的步驟與字句：首頁 hook 沒有 book 參數、沒有新字串', () => {
    const home = readFileSync(new URL('../screens/useImportTextFile.tsx', import.meta.url), 'utf8');
    expect(home).not.toContain('BOOK_IMPORT');
    expect(home).not.toContain('book=');
    expect(home).toContain('IMPORT_TEXT_UNREADABLE');
  });
});

/** 模擬 SampleProvider 的 dispatch：照 reducer 走，改字的 commit-text 之後交給 settleBookImportOnEdit。 */
function dispatchLikeProvider(h: Harness, action: Action) {
  const before = h.state;
  h.state = reduce(before, action);
  settleBookImportOnEdit(before, {
    getState: () => h.state,
    dispatch: (next) => dispatchLikeProvider(h, next),
    store,
  });
}
const editText = (h: Harness, nodeId: string, text: string) =>
  dispatchLikeProvider(h, { type: 'commit-text', projectId: BOOK, nodeId, text });

describe('WO-170 第 3 輪：一動手改正文就確認匯入並收起「復原」（九方 2026-12-17 22:46）', () => {
  const singleNodes = (): ChapterNode[] => [{ ...file('only', '單篇'), content: '【範例】原本的內容' }];
  const eventCount = (h: Harness) => countImportEvents(projectImportEventsOf(h.state, BOOK));

  it('單篇合併後沒改字就復原：還原為合併前原文，不算次數，用定稿提示', () => {
    const h = harness(bookState('single', singleNodes()));
    runImport(h, { kind: 'merge', text: '【範例】匯入的一段' });
    expect(undo(h)).toBe(true);
    expect(project(h).nodes[0]!.content).toBe('【範例】原本的內容');
    expect(h.state.toast).toBe('已復原，剛才匯入的文字已拿掉');
    expect(eventCount(h)).toBe(0);
  });

  it('單篇合併後 10 秒內改錯字：當場結算（算一次）、復原鈕消失、改過的字保留；再按復原沒有作用', () => {
    const h = harness(bookState('single', singleNodes()));
    runImport(h, { kind: 'merge', text: '【範例】匯入的一段' }, { eventId: 'imp-merge' });
    const edited = project(h).nodes[0]!.content!.replace('匯入', '滙入');
    editText(h, 'only', edited);
    expect(h.state.bookImportUndo).toBeNull();
    expect(project(h).nodes[0]!.content).toBe(edited);
    expect(eventCount(h)).toBe(1);
    expect(readImportEvents(store).byProject[BOOK]).toEqual(['imp-merge']);
    expect(undo(h)).toBe(false);
    expect(project(h).nodes[0]!.content).toBe(edited);
  });

  it('單篇合併後改錯字再續寫：新寫的字 100% 保留，只結算一次', () => {
    const h = harness(bookState('single', singleNodes()));
    runImport(h, { kind: 'merge', text: '【範例】匯入的一段' });
    editText(h, 'only', project(h).nodes[0]!.content!.replace('匯入', '滙入'));
    editText(h, 'only', `${project(h).nodes[0]!.content}雨停了。`);
    expect(project(h).nodes[0]!.content).toBe('【範例】原本的內容\n【範例】滙入的一段雨停了。');
    expect(eventCount(h)).toBe(1);
  });

  it('復原期內正文沒變的 commit-text（內容相同）不算動手：復原鈕還在', () => {
    const h = harness(bookState('single', singleNodes()));
    runImport(h, { kind: 'merge', text: '【範例】匯入的一段' });
    editText(h, 'only', project(h).nodes[0]!.content!);
    expect(h.state.bookImportUndo).not.toBeNull();
    expect(eventCount(h)).toBe(0);
  });

  it('改的是別本稿子的字：這本的復原鈕不受影響', () => {
    const h = harness(bookState('single', singleNodes()));
    runImport(h, { kind: 'merge', text: '【範例】匯入的一段' });
    h.state = reduce(h.state, { type: 'add-project', id: 'other', title: '【範例】另一本', shape: 'single' });
    h.state = reduce(h.state, { type: 'set-nodes', projectId: 'other', nodes: [file('o1', '另一本的篇')] });
    const pending = h.state.bookImportUndo;
    dispatchLikeProvider(h, { type: 'commit-text', projectId: 'other', nodeId: 'o1', text: '另一本改了字' });
    expect(h.state.projects.find((item) => item.id === 'other')!.nodes[0]!.content).toBe('另一本改了字');
    expect(h.state.bookImportUndo).toBe(pending);
    expect(eventCount(h)).toBe(0);
  });

  it('搬動、新增空幕不算動手改字：復原鈕還在', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const pending = h.state.bookImportUndo;
    const [first] = pending!.chapterIds;
    dispatchLikeProvider(h, {
      type: 'set-nodes',
      projectId: BOOK,
      nodes: project(h).nodes.map((volume) => ({
        ...volume,
        children: volume.children!.map((chapter) =>
          chapter.id === first ? { ...chapter, children: [{ ...scene('new-s', '新幕'), content: '' }] } : chapter,
        ),
      })),
    });
    expect(h.state.bookImportUndo).toBe(pending);
    expect(eventCount(h)).toBe(0);
  });

  it('全書統一標點改到沒開啟的匯入章：當場結算（算一次）、復原鈕收起、校正過的匯入章保留', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const ids = h.state.bookImportUndo!.chapterIds;
    const target = writingOrder(project(h).nodes).find((node) => node.id === ids[1])!;
    const after = `${target.content}（已統一標點）`;
    dispatchLikeProvider(h, {
      type: 'format-apply',
      projectId: BOOK,
      changes: [{ nodeId: target.id, before: target.content!, after }],
      snapshot: { projectId: BOOK, kind: 'unify-punctuation', scope: 'book', entries: [] },
    });
    expect(h.state.bookImportUndo).toBeNull();
    expect(eventCount(h)).toBe(1);
    expect(undo(h)).toBe(false);
    expect(writingOrder(project(h).nodes).find((node) => node.id === ids[1])!.content).toBe(after);
    expect(fileIds(h)).toHaveLength(7);
  });

  it('全書統一標點沒有改到任何字：不結算，復原鈕還在', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const pending = h.state.bookImportUndo;
    const same = writingOrder(project(h).nodes).find((node) => node.id === 'c1')!;
    dispatchLikeProvider(h, {
      type: 'format-apply',
      projectId: BOOK,
      changes: [{ nodeId: same.id, before: same.content!, after: same.content! }],
      snapshot: { projectId: BOOK, kind: 'unify-punctuation', scope: 'book', entries: [] },
    });
    expect(h.state.bookImportUndo).toBe(pending);
    expect(eventCount(h)).toBe(0);
  });

  it('匯入成章後去看看，在第一個匯入章末尾補一句：當場結算（算一次）、復原鈕消失、補的句子保留', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const [first] = h.state.bookImportUndo!.chapterIds;
    const body = writingOrder(project(h).nodes).find((node) => node.id === first)!.content!;
    editText(h, first!, `${body}\n【範例】補的一句過場。`);
    expect(h.state.bookImportUndo).toBeNull();
    expect(writingOrder(project(h).nodes).find((node) => node.id === first)!.content).toBe(`${body}\n【範例】補的一句過場。`);
    expect(eventCount(h)).toBe(1);
    expect(undo(h)).toBe(false);
    expect(fileIds(h)).toHaveLength(7);
  });

  it('匯入後把既有的幕拖進新章再復原：匯入章與匯入正文整批拿掉，幕搬回原本的章、字都在，不算次數', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const ids = h.state.bookImportUndo!.chapterIds;
    const nodes = project(h).nodes.map((volume) => ({
      ...volume,
      children: volume.children!.map((chapter) => {
        if (chapter.id === 'c1') return { ...chapter, children: chapter.children!.filter((item) => item.id !== 's2') };
        if (chapter.id === ids[0]) return { ...chapter, children: [scene('s2', '第二幕　賣花的孩子')] };
        return chapter;
      }),
    }));
    h.state = reduce(h.state, { type: 'set-nodes', projectId: BOOK, nodes });
    undo(h);
    const all = writingOrder(project(h).nodes);
    expect(all.filter((node) => ids.includes(node.id))).toEqual([]);
    expect(JSON.stringify(project(h).nodes)).not.toContain('霧散了以後');
    expect(project(h).nodes[0]!.children![0]!.children!.map((node) => node.id)).toEqual(['s1', 's2']);
    expect(all.find((node) => node.id === 's2')?.content).toBe('【範例】第二幕　賣花的孩子');
    expect(h.state.toast).toBe(bookImportUndone(3));
    expect(eventCount(h)).toBe(0);
  });

  it('匯入後在新章新增幕並寫字再復原：匯入章與匯入正文拿掉，新幕與字保留，不算次數', async () => {
    const h = harness(bookState('novel', novelNodes()));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! });
    const ids = h.state.bookImportUndo!.chapterIds;
    const nodes = project(h).nodes.map((volume) => ({
      ...volume,
      children: volume.children!.map((chapter) =>
        chapter.id === ids[2] ? { ...chapter, children: [{ ...scene('new-s', '新幕'), content: '作者新寫的字' }] } : chapter,
      ),
    }));
    h.state = reduce(h.state, { type: 'set-nodes', projectId: BOOK, nodes });
    undo(h);
    expect(writingOrder(project(h).nodes).find((node) => node.id === 'new-s')?.content).toBe('作者新寫的字');
    expect(fileIds(h)).toEqual(['c1', 'c2', 'c3', 'c4', 'new-s']);
    expect(JSON.stringify(project(h).nodes)).not.toContain('回信寫了一半');
    expect(eventCount(h)).toBe(0);
  });

  it('空白書匯入後在新章新增幕寫字再復原：匯入正文不殘留，新幕成為獨立章、字不丟', async () => {
    const h = harness(bookState('single', []));
    runImport(h, { kind: 'chapters', chapters: await splitChapters('第一章　來信\n【範例】信在抽屜裡。'), place: null });
    const [id] = h.state.bookImportUndo!.chapterIds;
    h.state = reduce(h.state, {
      type: 'set-nodes',
      projectId: BOOK,
      nodes: project(h).nodes.map((chapter) =>
        chapter.id === id ? { ...chapter, children: [{ ...scene('new-s', '新幕'), content: '作者新寫的字' }] } : chapter,
      ),
    });
    undo(h);
    expect(project(h).nodes.map((node) => node.id)).toEqual(['new-s']);
    expect(project(h).nodes[0]!.content).toBe('作者新寫的字');
    expect(JSON.stringify(project(h).nodes)).not.toContain('信在抽屜裡');
    expect(eventCount(h)).toBe(0);
  });
});

describe('WO-170 第 1 輪：存不下就不算匯入（必修 4）', () => {
  const failingStore = (): MemoryStore => {
    const bad = new MemoryStore();
    bad.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    return bad;
  };

  async function attempt(h: Harness, over: Partial<Parameters<typeof runBookImport>[0]> = {}) {
    return runBookImport({
      projectId: BOOK,
      mode: { kind: 'chapters', chapters: await splitChapters(), place: findPlaceOption(project(h).nodes, 'end')! },
      getState: () => h.state,
      dispatch: (action) => {
        h.actions.push(action);
        h.state = reduce(h.state, action);
      },
      store,
      now: () => NOW,
      localSpace: null,
      ...over,
    });
  }

  it('舊的 localStorage 暫存寫不進去：回 storage-failed、沒有任何動作、稿子與次數都沒變', async () => {
    const h = harness(bookState('novel', novelNodes()));
    const before = h.state;
    const outcome = await attempt(h, { store: failingStore() });
    expect(outcome).toEqual({ kind: 'storage-failed' });
    expect(h.actions).toHaveLength(0);
    expect(h.state).toBe(before);
    expect(h.state.bookImportUndo).toBeUndefined();
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(0);
  });

  it('沒有本機儲存也一樣：不匯入', async () => {
    const h = harness(bookState('novel', novelNodes()));
    expect(await attempt(h, { store: null })).toEqual({ kind: 'storage-failed' });
    expect(h.actions).toHaveLength(0);
  });

  it('App 空間暫存寫不進去：不匯入，並盡力把暫存還原成匯入前的稿子', async () => {
    const h = harness(bookState('novel', novelNodes()));
    const written: string[] = [];
    let calls = 0;
    const stash = {
      write: async (p: { nodes: ChapterNode[] }) => {
        calls += 1;
        written.push(JSON.stringify(p.nodes));
        if (calls === 1) throw new Error('QuotaExceededError');
      },
    };
    const before = JSON.stringify(project(h).nodes);
    const outcome = await attempt(h, { localSpace: stash as never });
    expect(outcome).toEqual({ kind: 'storage-failed' });
    expect(h.actions).toHaveLength(0);
    expect(written).toHaveLength(2);
    expect(written[0]).toContain('imp'); // 第一次試寫匯入後的稿子失敗
    expect(written[1]).toBe(before); // 還原成匯入前，不留未存下的章
    expect(JSON.stringify(project(h).nodes)).toBe(before);
  });

  it('App 空間讀回核對不符：視同失敗', async () => {
    const h = harness(bookState('novel', novelNodes()));
    const stash = { write: async () => undefined, verify: async () => false };
    expect(await attempt(h, { localSpace: stash as never })).toEqual({ kind: 'storage-failed' });
    expect(h.actions).toHaveLength(0);
  });

  it('檔案稿存本機副本失敗：不匯入、不計次；沒有因為存檔而結算（復原期不被誤結束）', async () => {
    const h = harness(bookState('novel', novelNodes()));
    h.state = { ...h.state, projects: h.state.projects.map((p) => ({ ...p, origin: 'file' as const, dbKey: 'k' })) };
    const calls: unknown[] = [];
    const snapshot = (async (_s: SampleState, _p: unknown, _persist: boolean, options?: { keepPendingImport?: boolean }) => {
      calls.push(options);
      throw new Error('QuotaExceededError');
    }) as never;
    expect(await attempt(h, { snapshot })).toEqual({ kind: 'storage-failed' });
    expect(h.actions).toHaveLength(0);
    expect(calls).toHaveLength(2); // 試寫＋還原
    expect(calls.every((options) => (options as { keepPendingImport?: boolean }).keepPendingImport === true)).toBe(true);
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(0);
  });

  it('寫成功：才送出匯入，畫面有完成提示與可復原的紀錄，次數仍等 10 秒後結算', async () => {
    const h = harness(bookState('novel', novelNodes()));
    const outcome = await attempt(h);
    expect(outcome.kind).toBe('imported');
    expect(h.actions.map((action) => action.type)).toEqual(['book-import']);
    expect(h.state.bookImportUndo).not.toBeNull();
    expect(countImportEvents(projectImportEventsOf(h.state, BOOK))).toBe(0);
    const saved = JSON.parse(store.getItem('jiufang-novel-m.outline.v1') ?? '[]') as Array<{ id: string; nodes: ChapterNode[] }>;
    expect(JSON.stringify(saved.find((item) => item.id === BOOK)?.nodes)).toContain('imp');
  });
});

describe('WO-170 第 1 輪：空白書以「沒有章」為準（必修 5）', () => {
  const emptyVolumes = (): ChapterNode[] => [volume('v1', '第一卷', []), volume('v2', '第二卷', [])];

  it('章刪光但留著空卷：視為空白書，章放在最上層最後面，空卷不動', async () => {
    const h = harness(bookState('novel', emptyVolumes()));
    const outcome = runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: null });
    expect(outcome.kind === 'imported' && outcome.doneText).toBe('已匯入 3 章');
    expect(project(h).nodes.map((node) => node.id).slice(0, 2)).toEqual(['v1', 'v2']);
    expect(project(h).nodes).toHaveLength(5);
    expect(project(h).shape).toBe('novel');
    undo(h);
    expect(project(h).nodes).toEqual(emptyVolumes());
  });

  it('原本是長篇、章卷刪光後只匯入一章：變成單篇；復原回到長篇', () => {
    const h = harness(bookState('novel', []));
    runImport(h, { kind: 'chapters', chapters: chaptersOf('【範例】一整篇'), place: null });
    expect(project(h).shape).toBe('single');
    expect(fileIds(h)).toHaveLength(1);
    undo(h);
    expect(project(h).shape).toBe('novel');
    expect(project(h).nodes).toEqual([]);
  });

  it('原本是長篇、刪光後匯入多章：仍是長篇', async () => {
    const h = harness(bookState('novel', []));
    runImport(h, { kind: 'chapters', chapters: await splitChapters(), place: null });
    expect(project(h).shape).toBe('novel');
    expect(fileIds(h)).toHaveLength(3);
  });

  it('留著空卷、長篇刪光、只匯入一章：單篇（空卷沒有字，不動它）', () => {
    const h = harness(bookState('novel', emptyVolumes()));
    runImport(h, { kind: 'chapters', chapters: chaptersOf('【範例】一整篇'), place: null });
    expect(project(h).shape).toBe('single');
    expect(project(h).nodes.map((node) => node.type)).toEqual(['folder', 'folder', 'file']);
  });
});
