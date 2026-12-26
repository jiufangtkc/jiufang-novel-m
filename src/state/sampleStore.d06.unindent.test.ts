/**
 * D-06：WO-175「去除段首縮排」專屬操作測試。
 * 走真實的 executeFormat／executeUndo 與 sampleStore reducer，
 * 驗證單章套用、全書套用、復原，以及不波及其他章幕。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { findNode } from '../data/demo';
import { executeFormat, executeUndo, type FormatFlowDeps, type FormatRequest } from '../editor/formatFlow';
import type { FormatScope } from '../editor/formatScope';
import { createState, reduce, type Action, type SampleState } from './sampleStore';

const NOON = new Date('2026-12-26T04:00:00Z');
const PID = 'p-d06-unindent';

const C1 = '　　甲甲甲\n\n　　乙乙　乙';
const S1 = ' 丁丁\n\t戊戊';
const C2 = '　　己己\r\n　　庚庚';
const V1 = '　　卷的正文不該被改';
const NO_INDENT = '沒有縮排的一章\n第二段';

function tree(): ChapterNode[] {
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '第一卷',
      content: V1,
      children: [
        {
          id: 'c1',
          type: 'file',
          title: '第一章',
          content: C1,
          children: [
            { id: 's1', type: 'scene', title: '第一幕', content: S1 },
            { id: 's2', type: 'scene', title: '第二幕', content: '' },
          ],
        },
        { id: 'c2', type: 'file', title: '第二章', content: NO_INDENT },
      ],
    },
    { id: 'c3', type: 'file', title: '第三章', content: C2 },
  ];
}

function baseState(): SampleState {
  let s = reduce(createState(NOON), { type: 'add-project', id: PID, title: '【範例】D-06 去除縮排', shape: 'novel' });
  s = reduce(s, { type: 'set-nodes', projectId: PID, nodes: tree() });
  return reduce(s, { type: 'focus-project', id: PID });
}

function content(state: SampleState, id: string): string | undefined {
  return findNode(state.projects.find((p) => p.id === PID)!.nodes, id)?.content;
}

function harness(currentId: string) {
  let state = baseState();
  let live: string | null = content(state, currentId) ?? '';
  const sent: Action[] = [];
  const send = (action: Action) => {
    sent.push(action);
    state = reduce(state, action);
  };
  const deps: FormatFlowDeps = {
    getNodes: () => state.projects.find((p) => p.id === PID)?.nodes ?? null,
    readLive: () => live,
    isComposing: () => false,
    syncCurrent: (next) => {
      live = next;
      send({ type: 'commit-text', projectId: PID, nodeId: currentId, text: next });
      return true;
    },
    applyOthers: (changes, snapshot) => send({ type: 'format-apply', projectId: PID, changes, snapshot }),
    undoOthers: (entries) => send({ type: 'format-undo', projectId: PID, entries }),
    clearSnapshot: () => send({ type: 'format-clear' }),
  };
  const request = (scope: FormatScope): FormatRequest => ({
    projectId: PID,
    currentId,
    openedProjectId: PID,
    openedChapterId: currentId,
    kind: 'unindent',
    scope,
  });
  return {
    sent,
    get state() {
      return state;
    },
    get live() {
      return live;
    },
    apply: (scope: FormatScope) => executeFormat(deps, request(scope)),
    undo: () => executeUndo(deps, { projectId: PID, currentId, snapshot: state.formatUndo }),
  };
}

describe('D-06 WO-175 去除段首縮排：單章、全書、復原', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOON);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('單章套用：只去掉目前這一章的段首空白，保留空行與行中空白，其他章幕完全不動', () => {
    const h = harness('c1');
    expect(h.apply('chapter')).toEqual({ status: 'applied', changedCount: 1 });
    expect(content(h.state, 'c1')).toBe('甲甲甲\n\n乙乙　乙');
    expect(h.live).toBe('甲甲甲\n\n乙乙　乙');
    expect(content(h.state, 's1')).toBe(S1);
    expect(content(h.state, 'c2')).toBe(NO_INDENT);
    expect(content(h.state, 'c3')).toBe(C2);
    expect(content(h.state, 'v1')).toBe(V1);
    expect(h.state.formatUndo).toMatchObject({ kind: 'unindent', scope: 'chapter' });
    expect(h.state.formatUndo?.entries.map((e) => e.nodeId)).toEqual(['c1']);
    expect(h.sent.map((a) => a.type)).toEqual(['commit-text', 'format-apply']);
  });

  it('單章套用在幕上：只改該幕，章本身不動', () => {
    const h = harness('s1');
    expect(h.apply('chapter')).toEqual({ status: 'applied', changedCount: 1 });
    expect(content(h.state, 's1')).toBe('丁丁\n戊戊');
    expect(content(h.state, 'c1')).toBe(C1);
  });

  it('單章套用：本來就沒有縮排時回報沒有變動，不產生復原快照', () => {
    const h = harness('c2');
    expect(h.apply('chapter')).toEqual({ status: 'unchanged' });
    expect(h.state.formatUndo ?? null).toBeNull();
    expect(content(h.state, 'c2')).toBe(NO_INDENT);
  });

  it('全書套用：每個有縮排的章與幕都處理（含 CRLF），無縮排與空白內容的不進快照，卷的正文不動', () => {
    const h = harness('c2');
    expect(h.apply('book')).toEqual({ status: 'applied', changedCount: 3 });
    expect(content(h.state, 'c1')).toBe('甲甲甲\n\n乙乙　乙');
    expect(content(h.state, 's1')).toBe('丁丁\n戊戊');
    expect(content(h.state, 'c3')).toBe('己己\r\n庚庚');
    expect(content(h.state, 'c2')).toBe(NO_INDENT);
    expect(content(h.state, 's2')).toBe('');
    expect(content(h.state, 'v1')).toBe(V1);
    expect(h.state.formatUndo?.entries.map((e) => e.nodeId).sort()).toEqual(['c1', 'c3', 's1']);
  });

  it('單章復原：正文回到原本的縮排，快照清空', () => {
    const h = harness('c1');
    h.apply('chapter');
    expect(h.undo()).toEqual({ status: 'restored', restoredCount: 1 });
    expect(content(h.state, 'c1')).toBe(C1);
    expect(h.live).toBe(C1);
    expect(h.state.formatUndo).toBeNull();
    expect(content(h.state, 's1')).toBe(S1);
  });

  it('全書復原：每一章幕都逐字回到原本縮排（含半形空格、Tab、CRLF）', () => {
    const h = harness('c1');
    expect(h.apply('book')).toEqual({ status: 'applied', changedCount: 3 });
    expect(h.undo()).toEqual({ status: 'restored', restoredCount: 3 });
    expect(content(h.state, 'c1')).toBe(C1);
    expect(content(h.state, 's1')).toBe(S1);
    expect(content(h.state, 'c3')).toBe(C2);
    expect(content(h.state, 'c2')).toBe(NO_INDENT);
    expect(content(h.state, 'v1')).toBe(V1);
    expect(h.state.formatUndo).toBeNull();
  });

  it('套用後使用者又改了字：復原整批停止，不覆蓋新字', () => {
    const h = harness('c1');
    h.apply('book');
    const after = content(h.state, 'c3');
    // 其他章在套用後被改動，復原必須整批取消
    const edited = reduce(h.state, { type: 'commit-text', projectId: PID, nodeId: 'c3', text: `${after}新字` });
    const plan = executeUndo(
      {
        getNodes: () => edited.projects.find((p) => p.id === PID)?.nodes ?? null,
        readLive: () => content(edited, 'c1') ?? '',
        isComposing: () => false,
        syncCurrent: () => true,
        applyOthers: () => undefined,
        undoOthers: () => undefined,
        clearSnapshot: () => undefined,
      },
      { projectId: PID, currentId: 'c1', snapshot: h.state.formatUndo },
    );
    expect(plan).toEqual({ status: 'invalid' });
    expect(content(edited, 'c1')).toBe('甲甲甲\n\n乙乙　乙');
  });

  it('套用兩次：第二次回報沒有變動，且不會洗掉第一次的復原快照', () => {
    const h = harness('c1');
    h.apply('book');
    const snapshot = h.state.formatUndo;
    expect(h.apply('book')).toEqual({ status: 'unchanged' });
    expect(h.state.formatUndo).toBe(snapshot);
    expect(h.undo()).toEqual({ status: 'restored', restoredCount: 3 });
    expect(content(h.state, 'c1')).toBe(C1);
  });
});
