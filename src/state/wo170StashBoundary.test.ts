import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { findPlaceOption } from '../domain/bookImport';
import type { KeyValueStore } from '../domain/outline';
import { resetLocalBookStashMemory, stashLocalProjects } from './localBookStash';

/**
 * WO-170 第 1 輪退修：裝置端 App 空間暫存與外部 .db 輸出的邊界。
 * 只用【範例】假稿；把 saveBookBytes 換成記錄器，直接看「寫進 .db 的匯入事件」。
 */

const written = vi.hoisted(() => ({
  calls: [] as Array<{ tree: unknown; importEvents: Record<string, unknown> | undefined }>,
}));

vi.mock('../db/library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/library')>();
  return {
    ...actual,
    saveBookBytes: vi.fn(async (...args: unknown[]) => {
      written.calls.push({ tree: args[4], importEvents: args[9] as Record<string, unknown> | undefined });
      return new Uint8Array([1]);
    }),
  };
});

import {
  appSpaceLocalStash,
  commitBookImport,
  createState,
  executeBackgroundAutoSave,
  previewTextImport,
  reduce,
  runSaveProjectAs,
  runBookImport,
  settleBookImport,
  settleBookImportOnEdit,
  stateWithSettledImport,
  undoBookImportNow,
  type Action,
  type SampleState,
} from './sampleStore';

const NOW = new Date('2026-12-17T05:00:00Z');
const BOOK = 'wo170-stash-book';

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

function file(id: string, name: string): ChapterNode {
  return { id, title: name, type: 'file', content: '【範例】原稿。' };
}

async function pendingState(): Promise<{ state: SampleState; eventId: string }> {
  let state = createState(NOW);
  state = reduce(state, { type: 'add-project', id: BOOK, title: '【範例】月台上的狐狸', shape: 'novel' });
  state = reduce(state, { type: 'set-nodes', projectId: BOOK, nodes: [file('c1', '第一章　末班車'), file('c2', '第二章　雨夜')] });
  const chapters = (await previewTextImport('第一章　來信\n【範例】信在抽屜裡。\n第二章　回信\n【範例】回信寫了一半。', '')).chapters;
  const project = state.projects.find((item) => item.id === BOOK)!;
  commitBookImport({
    projectId: BOOK,
    mode: { kind: 'chapters', chapters, place: findPlaceOption(project.nodes, 'end')! },
    getState: () => state,
    dispatch: (action: Action) => {
      state = reduce(state, action);
    },
    store: new MemoryStore(),
    now: () => NOW,
    newEventId: () => 'imp-stash-1',
  });
  expect(state.bookImportUndo?.eventId).toBe('imp-stash-1');
  return { state, eventId: 'imp-stash-1' };
}

const eventIdsOfLastWrite = () => Object.keys(written.calls.at(-1)?.importEvents ?? {});

describe('WO-170 退修：裝置端暫存不結算，外部 .db 輸出才結算', () => {
  beforeEach(() => {
    written.calls.length = 0;
  });

  it('App 空間暫存（停筆 0.8 秒、切章、去看看都走這條）：寫了匯入的正文，但不帶待結算事件、也不結束復原期', async () => {
    const { state } = await pendingState();
    const project = state.projects.find((item) => item.id === BOOK)!;
    await appSpaceLocalStash.write(project, state);
    expect(written.calls.length).toBe(1);
    expect(eventIdsOfLastWrite()).toEqual([]);
    // 暫存不改狀態；復原期仍在
    expect(state.bookImportUndo).not.toBeNull();
  });

  const autoSaveDeps = (getState: () => SampleState) => ({
    projectId: BOOK,
    getState,
    dispatch: () => {},
    env: { targets: async () => [], verify: async () => true } as never,
    getStatus: () => 'active' as const,
    lastSavedRevById: {},
    inflight: { current: null },
    isPreviouslyFailed: () => false,
    onSaved: () => {},
    onNeedsPermission: () => {},
    onFailed: () => {},
    onNoHandle: () => {},
  });

  it('外部檔案背景自動存檔：10 秒復原期內不寫回、也不結算；復原期結束後再寫，檔裡正文與匯入事件一致', async () => {
    const { state, eventId } = await pendingState();
    expect(await executeBackgroundAutoSave(autoSaveDeps(() => state))).toBe('skipped');
    expect(written.calls.length).toBe(0);
    expect(state.bookImportUndo).not.toBeNull();
    const settled = stateWithSettledImport(state, BOOK);
    await executeBackgroundAutoSave(autoSaveDeps(() => settled)).catch(() => undefined);
    expect(written.calls.length).toBeGreaterThan(0);
    expect(eventIdsOfLastWrite()).toEqual([eventId]);
  });

  it('另存：.db 的匯入事件與正文一致', async () => {
    const { state, eventId } = await pendingState();
    const project = state.projects.find((item) => item.id === BOOK)!;
    await runSaveProjectAs({
      state,
      project,
      dispatch: () => {},
      env: { canPickFiles: false } as never,
      preparedBytes: null,
    }).catch(() => undefined);
    expect(written.calls.length).toBeGreaterThan(0);
    expect(written.calls[0]!.importEvents && Object.keys(written.calls[0]!.importEvents)).toEqual([eventId]);
  });

  it('10 秒到時結算會算內容異動（contentRev 加一），裝置端暫存因此會再寫一次補上事件', async () => {
    const { state } = await pendingState();
    const before = state.contentRevById?.[BOOK] ?? 0;
    const settled = stateWithSettledImport(state, BOOK);
    expect(settled.bookImportUndo).toBeNull();
    expect(settled.contentRevById?.[BOOK] ?? 0).toBe(before + 1);
  });

  describe('本機新稿的 App 空間副本（讀回驗證）', () => {
    const recordingStash = {
      async write(project: Parameters<typeof appSpaceLocalStash.write>[0], st: SampleState) {
        await appSpaceLocalStash.write(project, st);
      },
    };
    const stashNow = (state: SampleState) =>
      stashLocalProjects({
        store: new MemoryStore(),
        projects: state.projects,
        getState: () => state,
        activeProjectId: BOOK,
        stash: recordingStash,
        dispatch: () => {},
        onStashResult: () => {},
      }).done;
    const lastTreeText = () => JSON.stringify(written.calls.at(-1)?.tree);

    beforeEach(() => {
      resetLocalBookStashMemory();
    });

    it('情境 A：匯入後停筆第一次暫存 → 10 秒結算 → 第二次寫入，副本有匯入正文且有匯入事件', async () => {
      let { state, eventId } = await pendingState();
      await stashNow(state);
      expect(written.calls.length).toBe(1);
      expect(lastTreeText()).toContain('信在抽屜裡');
      expect(eventIdsOfLastWrite()).toEqual([]);
      // 同一個稿子物件、事件沒變：不重寫
      await stashNow(state);
      expect(written.calls.length).toBe(1);
      // 10 秒到：結算只改事件（稿子物件不變），仍要補寫
      settleBookImport({
        getState: () => state,
        dispatch: (action: Action) => {
          state = reduce(state, action);
        },
        store: new MemoryStore(),
      });
      await stashNow(state);
      expect(written.calls.length).toBe(2);
      expect(lastTreeText()).toContain('信在抽屜裡');
      expect(eventIdsOfLastWrite()).toEqual([eventId]);
    });

    it('情境 B：匯入後停筆第一次暫存 → 10 秒內按復原 → 副本回到匯入前正文，沒有匯入事件', async () => {
      let { state } = await pendingState();
      await stashNow(state);
      expect(lastTreeText()).toContain('信在抽屜裡');
      undoBookImportNow({
        projectId: BOOK,
        getState: () => state,
        dispatch: (action: Action) => {
          state = reduce(state, action);
        },
        store: new MemoryStore(),
      });
      await stashNow(state);
      expect(written.calls.length).toBe(2);
      expect(lastTreeText()).not.toContain('信在抽屜裡');
      expect(lastTreeText()).toContain('末班車');
      expect(eventIdsOfLastWrite()).toEqual([]);
    });

    it('整段流程：書內匯入（寫進副本）→ 作者改字當場結算 → 副本補寫匯入事件，正文是改過的字', async () => {
      let state = createState(NOW);
      state = reduce(state, { type: 'add-project', id: BOOK, title: '【範例】月台上的狐狸', shape: 'novel' });
      state = reduce(state, { type: 'set-nodes', projectId: BOOK, nodes: [file('c1', '第一章　末班車'), file('c2', '第二章　雨夜')] });
      const store = new MemoryStore();
      const dispatch = (action: Action) => {
        const before = state;
        state = reduce(before, action);
        settleBookImportOnEdit(before, { getState: () => state, dispatch, store });
      };
      const chapters = (await previewTextImport('第一章　來信\n【範例】信在抽屜裡。', '')).chapters;
      const outcome = await runBookImport({
        projectId: BOOK,
        mode: { kind: 'chapters', chapters, place: findPlaceOption(state.projects[state.projects.length - 1]!.nodes, 'end')! },
        getState: () => state,
        dispatch,
        store,
        localSpace: recordingStash,
        now: () => NOW,
        newEventId: () => 'imp-flow-1',
      });
      expect(outcome.kind).toBe('imported');
      const writesAfterImport = written.calls.length;
      expect(writesAfterImport).toBeGreaterThan(0);
      expect(lastTreeText()).toContain('信在抽屜裡');
      expect(eventIdsOfLastWrite()).toEqual([]);
      const imported = state.bookImportUndo!.chapterIds[0]!;
      dispatch({ type: 'commit-text', projectId: BOOK, nodeId: imported, text: '【範例】信在抽屜裡。又補一句。' });
      expect(state.bookImportUndo).toBeNull();
      await stashNow(state);
      expect(written.calls.length).toBeGreaterThan(writesAfterImport);
      expect(lastTreeText()).toContain('又補一句');
      expect(eventIdsOfLastWrite()).toEqual(['imp-flow-1']);
    });
  });
});
