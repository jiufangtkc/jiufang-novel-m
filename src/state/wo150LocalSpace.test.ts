import { beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_STORAGE_FALLBACK_HINT, LOCAL_BOOK_MIGRATE_FAIL_HINT } from '../copy/manuscriptVersionCopy';
import { DEMO_PROJECTS, findNode, type ChapterNode, type DemoProject } from '../data/demo';
import { createArchiveClient, type ArchiveBacking } from '../db/chapterArchive';
import { unmarkBookRemoved } from '../db/removedBooks';
import { emptyArchive, type BookArchive } from '../domain/chapterVersions';
import { applyPendingDrafts, loadPendingDrafts, rememberPendingDraft } from '../editor/pendingDrafts';
import { isLocalSpaceStored, markLocalSpaceStored, resetLocalSpaceRegistry } from '../domain/localBookMigration';
import {
  loadLocalIndex,
  loadProjects,
  OUTLINE_STORAGE_KEY,
  saveProjects,
  type KeyValueStore,
} from '../domain/outline';
import { resolveAutoSaveStatus } from '../domain/autoSave';
import { IMPORT_EVENTS_KEY } from './importEvents';
import {
  canPromoteAfterLeaveFlush,
  resetLocalBookStashMemory,
  type LocalSpaceStash,
} from './localBookStash';
import { removeProjectFromDevice } from './removeFromDevice';
import {
  addProjectAction,
  createState,
  persistProjectNow,
  reduce,
  runConfirmedImport,
  runLocalBookMigration,
  wholeTextImportChapters,
  type Action,
  type SampleState,
} from './sampleStore';

/** 測試用的本機儲存：可設定單一值的長度上限，超過就丟錯（模擬 localStorage 配額已滿）。 */
function memoryStore(maxValueLength = Number.POSITIVE_INFINITY): KeyValueStore & {
  map: Map<string, string>;
  removeItem(key: string): void;
} {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > maxValueLength) throw new Error('QuotaExceededError');
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

/** 測試用的 App 空間暫存：記下每本寫進去的整本 JSON；可指定哪些代號寫入或讀回核對失敗。 */
function fakeStash(options: { failWrite?: boolean; failVerifyIds?: string[]; failWriteIds?: string[] } = {}) {
  const written = new Map<string, string>();
  const discarded: string[] = [];
  const stash: LocalSpaceStash = {
    async write(project) {
      if (options.failWrite || options.failWriteIds?.includes(project.id)) {
        throw new Error('App 空間寫入失敗');
      }
      written.set(project.id, JSON.stringify(project));
    },
    async verify(project) {
      return !options.failVerifyIds?.includes(project.id) && written.has(project.id);
    },
    async discard(id) {
      discarded.push(id);
      written.delete(id);
    },
  };
  return { stash, written, discarded };
}

const NOW = new Date('2026-12-03T10:00:00+08:00');
const LONG = '【範例】很長的正文。'.repeat(3000); // 約 3 萬字

function setLeafBody(nodes: ChapterNode[], text: string): ChapterNode[] {
  let done = false;
  const walk = (list: ChapterNode[]): ChapterNode[] =>
    list.map((node) => {
      if (node.children?.length) return { ...node, children: walk(node.children) };
      if (!done) {
        done = true;
        return { ...node, content: text };
      }
      return node;
    });
  return walk(nodes);
}

function newBookState(id: string, title = '【範例】新稿', body = LONG): SampleState {
  const base = reduce(createState(NOW), addProjectAction(id, title, 'novel', NOW.getTime(), null));
  return {
    ...base,
    projects: base.projects.map((project) =>
      project.id === id ? { ...project, nodes: setLeafBody(project.nodes, body) } : project,
    ),
  };
}

function projectOf(state: SampleState, id: string): DemoProject {
  return state.projects.find((project) => project.id === id)!;
}

beforeEach(() => {
  resetLocalSpaceRegistry();
  resetLocalBookStashMemory();
});

describe('WO-150 新稿暫存改走 App 空間', () => {
  it('正常路徑：整本寫進 App 空間，outline.v1 只留小索引、不含長正文，畫面仍是還沒存成檔案', async () => {
    const id = 'p-1800000000001';
    const state = newBookState(id);
    const store = memoryStore();
    const { stash, written } = fakeStash();
    const results: Array<[string, boolean]> = [];
    const dispatched: Action[] = [];

    const ok = await persistProjectNow({
      state,
      projectId: id,
      dispatch: (action) => dispatched.push(action),
      onStashResult: (projectId, passed) => results.push([projectId, passed]),
      store,
      localSpace: stash,
    });

    expect(ok).toBe(true);
    expect(written.get(id)).toContain('很長的正文');
    const raw = store.getItem(OUTLINE_STORAGE_KEY)!;
    expect(raw).not.toContain('很長的正文');
    expect(raw.length).toBeLessThan(2000);
    const index = loadLocalIndex(store);
    expect(index).toHaveLength(1);
    expect(index[0]).toMatchObject({ id, title: '【範例】新稿', dbKey: id, localSpace: 'app-space' });
    // 小索引不當成稿子（正文由 App 空間讀回），首頁不會出現重複稿
    expect(loadProjects(store)).toEqual([]);
    // 正常情況不走退回路徑：沒有「暫存可能不穩」提示
    expect(dispatched.some((a) => a.type === 'toast' && a.message === LOCAL_STORAGE_FALLBACK_HINT)).toBe(false);
    expect(results).toContainEqual([id, true]);
    // 仍是還沒存成檔案：沒有被設成 origin: 'file'
    const project = projectOf(state, id);
    expect(project.origin).not.toBe('file');
    expect(project.hasExternalFile).toBeFalsy();
    expect(
      resolveAutoSaveStatus({
        canPickFiles: true,
        isSample: false,
        removed: false,
        hasSavedFile: Boolean(project.hasExternalFile),
        needsNewName: false,
        permission: 'granted',
        lastAutoSaveFailed: false,
      }),
    ).toBe('unsaved');
  });

  it('沒變的稿子不重寫；內容變了才再寫一次', async () => {
    const id = 'p-1800000000002';
    const state = newBookState(id);
    const store = memoryStore();
    let writes = 0;
    const stash: LocalSpaceStash = {
      async write() {
        writes += 1;
      },
    };
    const run = (s: SampleState) =>
      persistProjectNow({
        state: s,
        projectId: id,
        dispatch: () => undefined,
        onStashResult: () => undefined,
        store,
        localSpace: stash,
      });
    await run(state);
    await run(state);
    expect(writes).toBe(1);
    const changed = {
      ...state,
      projects: state.projects.map((p) => ({ ...p, title: '改了書名' })),
    };
    await run(changed);
    expect(writes).toBe(2);
  });

  it('App 空間寫入失敗：退回舊路徑（整本留在 outline.v1）並明確提示，不當成已暫存成功之外的假訊息', async () => {
    const id = 'p-1800000000003';
    const state = newBookState(id, '【範例】退回稿', '【範例】短內容');
    const store = memoryStore();
    const { stash } = fakeStash({ failWrite: true });
    const dispatched: Action[] = [];
    const results: Array<[string, boolean]> = [];
    const ok = await persistProjectNow({
      state,
      projectId: id,
      dispatch: (action) => dispatched.push(action),
      onStashResult: (projectId, passed) => results.push([projectId, passed]),
      store,
      localSpace: stash,
    });
    expect(ok).toBe(true); // 退回的 localStorage 寫成功
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toContain('短內容');
    expect(dispatched).toContainEqual({ type: 'toast', message: LOCAL_STORAGE_FALLBACK_HINT });
  });

  it('App 空間與退回路徑都寫不進去：回報失敗，不顯示成已暫存', async () => {
    const id = 'p-1800000000004';
    const state = newBookState(id);
    const store = memoryStore(1000); // 配額很小：整本寫不進去
    const { stash } = fakeStash({ failWrite: true });
    const results: Array<[string, boolean]> = [];
    const dispatched: Action[] = [];
    const ok = await persistProjectNow({
      state,
      projectId: id,
      dispatch: (action) => dispatched.push(action),
      onStashResult: (projectId, passed) => results.push([projectId, passed]),
      store,
      localSpace: stash,
    });
    expect(ok).toBe(false);
    expect(results).toContainEqual([id, false]);
    expect(results).not.toContainEqual([id, true]);
    expect(dispatched.some((a) => a.type === 'record-auto-save')).toBe(false);
  });

  it('localSpace 為 null：維持舊的 localStorage 暫存（既有行為不變）', async () => {
    const id = 'p-1800000000005';
    const state = newBookState(id, '【範例】舊路徑', '【範例】舊路徑內容');
    const store = memoryStore();
    const ok = await persistProjectNow({
      state,
      projectId: id,
      dispatch: () => undefined,
      onStashResult: () => undefined,
      store,
      localSpace: null,
    });
    expect(ok).toBe(true);
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toContain('舊路徑內容');
  });
});

describe('WO-150 匯入文字檔長文改走 App 空間', () => {
  const importInput = (
    state: { current: SampleState },
    store: ReturnType<typeof memoryStore>,
    stash: LocalSpaceStash | null,
  ) => ({
    filename: '【範例】長文.txt',
    chapters: wholeTextImportChapters(LONG),
    getState: () => state.current,
    dispatch: (action: Action) => {
      state.current = reduce(state.current, action);
    },
    store,
    busy: { current: false },
    yieldToUi: async () => undefined,
    newBookGoal: 100000,
    localSpace: stash,
  });

  it('成功：整本寫進 App 空間、先於建稿；outline.v1 沒有整本正文；稿子建好', async () => {
    const holder = { current: createState(NOW) };
    const store = memoryStore();
    const { stash, written } = fakeStash();
    const outcome = await runConfirmedImport(importInput(holder, store, stash));
    expect(outcome.kind).toBe('imported');
    if (outcome.kind !== 'imported') return;
    expect(written.has(outcome.id)).toBe(true);
    expect(written.get(outcome.id)).toContain('很長的正文');
    const raw = store.getItem(OUTLINE_STORAGE_KEY)!;
    expect(raw).not.toContain('很長的正文');
    expect(projectOf(holder.current, outcome.id)).toBeTruthy();
    expect(store.getItem(IMPORT_EVENTS_KEY)).toBeTruthy();
  });

  it('App 空間寫不進去：不建稿、不留匯入事件，回 storage-failed', async () => {
    const holder = { current: createState(NOW) };
    const store = memoryStore();
    const { stash, written } = fakeStash({ failWrite: true });
    const outcome = await runConfirmedImport(importInput(holder, store, stash));
    expect(outcome.kind).toBe('storage-failed');
    expect(holder.current.projects).toHaveLength(0);
    expect(store.getItem(IMPORT_EVENTS_KEY)).toBeNull();
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toBeNull();
    expect(written.size).toBe(0);
  });

  it('讀回核對不符：不建稿，並把剛寫進去的副本拿掉', async () => {
    const holder = { current: createState(NOW) };
    const store = memoryStore();
    const probe = fakeStash();
    const stash: LocalSpaceStash = { ...probe.stash, verify: async () => false };
    const outcome = await runConfirmedImport(importInput(holder, store, stash));
    expect(outcome.kind).toBe('storage-failed');
    expect(holder.current.projects).toHaveLength(0);
    expect(probe.discarded).toHaveLength(1);
    expect(probe.written.size).toBe(0);
  });

  it('localSpace 為 null：沿用舊的匯入路徑（既有行為不變）', async () => {
    const holder = { current: createState(NOW) };
    const store = memoryStore();
    const outcome = await runConfirmedImport(importInput(holder, store, null));
    expect(outcome.kind).toBe('imported');
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toContain('很長的正文');
  });
});

describe('WO-150 舊 outline.v1 整本資料遷移', () => {
  function legacyState(ids: string[]): { state: SampleState; store: ReturnType<typeof memoryStore> } {
    const store = memoryStore();
    let state = createState(NOW);
    for (const id of ids) {
      state = reduce(state, addProjectAction(id, `【範例】舊稿 ${id}`, 'novel', NOW.getTime(), null));
      state = {
        ...state,
        projects: state.projects.map((p) =>
          p.id === id ? { ...p, nodes: setLeafBody(p.nodes, `【範例】舊正文 ${id}。${LONG}`) } : p,
        ),
      };
    }
    saveProjects(store, state.projects);
    return { state, store };
  }

  it('讀回核對成功才縮小：outline.v1 變小索引，正文在 App 空間', async () => {
    const { state, store } = legacyState(['p-1800000000011']);
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toContain('舊正文');
    const { stash, written } = fakeStash();
    const dispatched: Action[] = [];
    const result = await runLocalBookMigration({
      getState: () => state,
      store,
      dispatch: (a) => dispatched.push(a),
      stash,
    });
    expect(result.migrated).toEqual(['p-1800000000011']);
    expect(result.failed).toEqual([]);
    expect(written.has('p-1800000000011')).toBe(true);
    const raw = store.getItem(OUTLINE_STORAGE_KEY)!;
    expect(raw).not.toContain('舊正文');
    expect(loadLocalIndex(store).map((e) => e.id)).toEqual(['p-1800000000011']);
  });

  it('核對失敗：舊資料原封不動並提示；多本之中一本失敗不影響已成功的', async () => {
    const ids = ['p-1800000000021', 'p-1800000000022', 'p-1800000000023'];
    const { state, store } = legacyState(ids);
    const { stash, written } = fakeStash({ failVerifyIds: ['p-1800000000022'] });
    const dispatched: Action[] = [];
    const result = await runLocalBookMigration({
      getState: () => state,
      store,
      dispatch: (a) => dispatched.push(a),
      stash,
    });
    expect(result.migrated.sort()).toEqual(['p-1800000000021', 'p-1800000000023']);
    expect(result.failed).toEqual(['p-1800000000022']);
    expect([...written.keys()].sort()).toContain('p-1800000000021');
    const raw = store.getItem(OUTLINE_STORAGE_KEY)!;
    // 失敗那一本的舊整本資料還在
    expect(raw).toContain('舊正文 p-1800000000022');
    // 成功的兩本已縮小
    expect(raw).not.toContain('舊正文 p-1800000000021');
    expect(raw).not.toContain('舊正文 p-1800000000023');
    expect(dispatched).toContainEqual({ type: 'toast', message: LOCAL_BOOK_MIGRATE_FAIL_HINT });
  });

  it('寫入丟錯：舊資料不動', async () => {
    const { state, store } = legacyState(['p-1800000000031']);
    const { stash } = fakeStash({ failWriteIds: ['p-1800000000031'] });
    const result = await runLocalBookMigration({
      getState: () => state,
      store,
      dispatch: () => undefined,
      stash,
    });
    expect(result.failed).toEqual(['p-1800000000031']);
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toContain('舊正文');
  });

  it('內建範例書不遷移成使用者稿', async () => {
    const sample = DEMO_PROJECTS[0]!;
    const base = createState(NOW);
    const state: SampleState = { ...base, projects: [structuredClone(sample)] };
    const store = memoryStore();
    saveProjects(store, state.projects);
    const { stash, written } = fakeStash();
    const result = await runLocalBookMigration({
      getState: () => state,
      store,
      dispatch: () => undefined,
      stash,
    });
    expect(result.migrated).toEqual([]);
    expect(written.size).toBe(0);
  });
});

describe('WO-150 刪稿', () => {
  it('刪還沒存成檔案的新稿：清掉它的小索引與 App 空間副本代號，其他稿的索引仍在；舊封存只清這一本', async () => {
    const a = 'p-1800000000041';
    const b = 'p-1800000000042';
    const store = memoryStore();
    const { stash } = fakeStash();
    for (const id of [a, b]) {
      await persistProjectNow({
        state: newBookState(id),
        projectId: id,
        dispatch: () => undefined,
        onStashResult: () => undefined,
        store,
        localSpace: stash,
      });
    }
    // 兩本都在小索引（第二次存會帶著第一本的索引一起保留）
    expect(loadLocalIndex(store).map((e) => e.id).sort()).toEqual([a, b].sort());

    const removedCopies: string[] = [];
    const removedArchives: string[] = [];
    const done = await removeProjectFromDevice({
      project: { id: a },
      store,
      removeCopy: async (key) => {
        removedCopies.push(key);
      },
      removeTarget: async () => undefined,
      removeArchive: async (key) => {
        removedArchives.push(key);
      },
    });
    expect(done).toBe('complete');
    expect(removedCopies).toEqual([a]);
    expect(removedArchives).toEqual([a]);
    expect(loadLocalIndex(store).map((e) => e.id)).toEqual([b]);
    unmarkBookRemoved(a);
  });

  it('稿子有 id 與 dbKey 兩個代號時，兩個代號的舊封存都清', async () => {
    const removedArchives: string[] = [];
    const done = await removeProjectFromDevice({
      project: { id: 'p-1800000000051', dbKey: 'file-1800000000051' },
      store: memoryStore(),
      removeCopy: async () => undefined,
      removeTarget: async () => undefined,
      removeArchive: async (key) => {
        removedArchives.push(key);
      },
    });
    expect(done).toBe('complete');
    expect(removedArchives.sort()).toEqual(['file-1800000000051', 'p-1800000000051']);
    unmarkBookRemoved('p-1800000000051');
    unmarkBookRemoved('file-1800000000051');
  });

  it('舊封存清不掉不影響刪稿本身', async () => {
    const done = await removeProjectFromDevice({
      project: { id: 'p-1800000000061' },
      store: memoryStore(),
      removeCopy: async () => undefined,
      removeTarget: async () => undefined,
      removeArchive: async () => {
        throw new Error('封存庫打不開');
      },
    });
    // WO-158：稿子主體照樣刪掉（不擋刪稿），但不再裝作全清乾淨，回「還有零碎暫存」。
    expect(done).toBe('leftovers');
    unmarkBookRemoved('p-1800000000061');
  });

  it('chapterArchive.remove 只刪指定那一本，不動其他本', async () => {
    const data = new Map<string, BookArchive>();
    const backing: ArchiveBacking = {
      async read(bookId) {
        return data.get(bookId) ?? emptyArchive();
      },
      async write(bookId, archive) {
        data.set(bookId, archive);
      },
      async remove(bookId) {
        data.delete(bookId);
      },
    };
    const client = createArchiveClient(backing);
    const withDeleted = (id: string): BookArchive => ({
      ...emptyArchive(),
      deletedCards: [{ id } as never],
    });
    await client.update('book-a', () => withDeleted('a'));
    await client.update('book-b', () => withDeleted('b'));
    await client.remove('book-a');
    expect(data.has('book-a')).toBe(false);
    expect(data.has('book-b')).toBe(true);
    expect((await client.read('book-a')).deletedCards).toEqual([]);
    expect((await client.read('book-b')).deletedCards).toHaveLength(1);
  });
});

describe('WO-150 返工 1：短窗保護與核對順序', () => {
  function firstLeafId(nodes: ChapterNode[]): string {
    for (const node of nodes) {
      if (node.children?.length) return firstLeafId(node.children);
      return node.id;
    }
    throw new Error('沒有葉節點');
  }

  it('切章留下的離章副本：整本寫進 App 空間並核對成功前一直保留（含寫入失敗）；成功後才清；重開時套回最新字', async () => {
    const id = 'p-1800000000071';
    const state = newBookState(id, '【範例】切章稿', '【範例】章一舊內容');
    const store = memoryStore();
    const chapterId = firstLeafId(projectOf(state, id).nodes);
    rememberPendingDraft(store, { projectId: id, chapterId, text: '【範例】剛打的最新字' });

    // 寫入失敗：副本還在，重開時能套回最新的字
    const failing = fakeStash({ failWrite: true });
    await persistProjectNow({
      state,
      projectId: id,
      dispatch: () => undefined,
      onStashResult: () => undefined,
      store,
      localSpace: failing.stash,
    });
    const kept = loadPendingDrafts(store);
    expect(kept).toHaveLength(1);
    const recovered = applyPendingDrafts(projectOf(state, id).nodes, kept, id);
    expect(findNode(recovered, chapterId)?.content).toBe('【範例】剛打的最新字');

    // 寫入成功且核對通過：副本才被清掉
    const good = fakeStash();
    await persistProjectNow({
      state,
      projectId: id,
      dispatch: () => undefined,
      onStashResult: () => undefined,
      store,
      localSpace: good.stash,
    });
    expect(loadPendingDrafts(store)).toHaveLength(0);
  });

  it('全新稿第一次暫存：讀回核對不符就不登記、不縮小 outline.v1，整本仍在', async () => {
    const id = 'p-1800000000072';
    const state = newBookState(id, '【範例】核對稿', '【範例】核對稿內容');
    const store = memoryStore();
    const { stash } = fakeStash({ failVerifyIds: [id] });
    const ok = await persistProjectNow({
      state,
      projectId: id,
      dispatch: () => undefined,
      onStashResult: () => undefined,
      store,
      localSpace: stash,
    });
    expect(ok).toBe(true); // 退回舊路徑寫成功
    expect(isLocalSpaceStored(id)).toBe(false);
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toContain('核對稿內容');
    expect(loadLocalIndex(store)).toEqual([]);
  });

  it('離開頁面的暫存：未登記的本機稿核對不符或丟錯不升格，舊整本仍在 outline.v1；已登記／檔案稿／核對通過才升格', async () => {
    const id = 'p-1800000000081';
    const store = memoryStore();
    let state = reduce(createState(NOW), addProjectAction(id, '【範例】離開稿', 'novel', NOW.getTime(), null));
    state = {
      ...state,
      projects: state.projects.map((p) => ({ ...p, nodes: setLeafBody(p.nodes, '【範例】離開前整本正文') })),
    };
    saveProjects(store, state.projects);
    const project = projectOf(state, id);

    // 遷移核對失敗 → 離開頁面的 flush 核對不符：不升格，outline.v1 完整寫法不動
    const failing = fakeStash({ failVerifyIds: [id] });
    await runLocalBookMigration({ getState: () => state, store, dispatch: () => undefined, stash: failing.stash });
    expect(await canPromoteAfterLeaveFlush(project, failing.stash.verify)).toBe(false);
    expect(await canPromoteAfterLeaveFlush(project, async () => {
      throw new Error('讀不回來');
    })).toBe(false);
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toContain('離開前整本正文');

    // 核對通過才可升格
    expect(await canPromoteAfterLeaveFlush(project, async () => true)).toBe(true);
    // 沒有 App 空間（舊路徑）維持舊行為
    expect(await canPromoteAfterLeaveFlush(project, undefined)).toBe(true);
    // 檔案稿不受影響，也不會多讀回
    let called = 0;
    const counting = async () => {
      called += 1;
      return false;
    };
    expect(await canPromoteAfterLeaveFlush({ ...project, origin: 'file' }, counting)).toBe(true);
    expect(called).toBe(0);
    // 已登記為已搬進 App 空間：不重複核對
    markLocalSpaceStored(id);
    expect(await canPromoteAfterLeaveFlush(project, counting)).toBe(true);
    expect(called).toBe(0);
  });

  it('遷移核對失敗的舊稿：之後一般暫存若仍核對不符，舊整本不會被縮掉；核對通過才縮小', async () => {
    const id = 'p-1800000000073';
    const store = memoryStore();
    let state = reduce(createState(NOW), addProjectAction(id, '【範例】舊稿', 'novel', NOW.getTime(), null));
    state = {
      ...state,
      projects: state.projects.map((p) => ({ ...p, nodes: setLeafBody(p.nodes, '【範例】舊整本正文') })),
    };
    saveProjects(store, state.projects);

    const failing = fakeStash({ failVerifyIds: [id] });
    const migration = await runLocalBookMigration({
      getState: () => state,
      store,
      dispatch: () => undefined,
      stash: failing.stash,
    });
    expect(migration.failed).toEqual([id]);

    // 遷移失敗後，一般暫存（核對仍不符）：舊整本仍在
    await persistProjectNow({
      state,
      projectId: id,
      dispatch: () => undefined,
      onStashResult: () => undefined,
      store,
      localSpace: failing.stash,
    });
    expect(isLocalSpaceStored(id)).toBe(false);
    expect(store.getItem(OUTLINE_STORAGE_KEY)).toContain('舊整本正文');

    // 之後核對通過：才縮小成索引
    const good = fakeStash();
    const changed = { ...state, projects: state.projects.map((p) => ({ ...p })) };
    await persistProjectNow({
      state: changed,
      projectId: id,
      dispatch: () => undefined,
      onStashResult: () => undefined,
      store,
      localSpace: good.stash,
    });
    expect(isLocalSpaceStored(id)).toBe(true);
    expect(store.getItem(OUTLINE_STORAGE_KEY)).not.toContain('舊整本正文');
  });
});
