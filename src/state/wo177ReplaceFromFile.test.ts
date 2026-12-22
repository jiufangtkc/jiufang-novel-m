/**
 * WO-177：換成原檔內容的實際步驟（replaceProjectWithFileBytes）。
 * 重點：先備份、壞檔不動稿子、寫入失敗退回、備份不當成稿子列出、刪稿時一起刪、換好後本機改動標記清掉。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDirectoryAppSpace,
  createMemoryDirectory,
  createMirroredSpace,
  type AppSpace,
} from '../db/appSpace';
import type { DiskFile, TargetStore } from '../db/fileTarget';
import { fingerprintBytes } from '../db/fingerprint';
import { beforeFileUpdateKey, getBook, loadStoredBooks, putBook, removeBook, writeBookBytes } from '../db/library';
import { recallOpenFile, recallOpenFileFingerprint } from '../db/openFileMemory';
import type { FileProjectInfo } from '../db/projectFile';
import { resetRemovedBooksForTest } from '../db/removedBooks';
import { LIVE_DRAFT_KEY, writeLiveDraft } from '../editor/liveDraft';
import { resetNavMemoryCache } from './navMemory';
import {
  createState,
  openDatabaseManuscript,
  reduce,
  replaceProjectWithFileBytes,
  type Action,
  type SampleState,
} from './sampleStore';

const spaces = vi.hoisted(() => ({ current: null as AppSpace | null }));
vi.mock('../db/browserSpace', () => ({ appSpace: async () => spaces.current! }));

const UUID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const BASE_MS = Date.parse('2026-12-22T04:00:00Z');

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
  };
}

const info = (title: string): FileProjectInfo => ({
  title,
  logline: '',
  currentTheme: 'dark',
  globalFontFamily: 'sans',
  globalFontSize: 16,
  editorFontFamily: 'serif',
  editorFontSize: 16,
  targetWordCount: 100000,
  dailyTargetWordCount: 1000,
  categoryOrder: null,
  expandedCategories: null,
  categoriesMeta: '{}',
  lastOpenedNodeId: 'c1',
  lastCursorPosition: 0,
});

const sampleDb = (text: string, uuid = UUID) =>
  writeBookBytes(
    null,
    info('道劍'),
    [{ id: 'c1', type: 'file', title: '第一章　', progress: 'Draft', content: text }],
    [],
    [],
    undefined,
    undefined,
    { bookUuid: uuid, createdAtMs: BASE_MS, originBookUuid: null },
  );

function diskFile(): DiskFile {
  return {
    name: '道劍.db',
    async read() {
      return new Uint8Array();
    },
    async write() {},
    async queryPermission() {
      return 'granted';
    },
    async requestPermission() {
      return 'granted';
    },
  };
}

let store: ReturnType<typeof memoryStore>;
let space: AppSpace;
let state: SampleState;
let saved: Array<{ key: string; fp: string | null | undefined }>;
const targets: TargetStore = {
  async save(key, target) {
    saved.push({ key, fp: target.lastKnownFingerprint });
  },
  async load() {
    return null;
  },
  async remove() {},
};
const dispatch = (action: Action) => {
  state = reduce(state, action);
};

beforeEach(() => {
  store = memoryStore();
  vi.stubGlobal('localStorage', store);
  resetNavMemoryCache();
  resetRemovedBooksForTest();
  space = createMirroredSpace(
    createDirectoryAppSpace(createMemoryDirectory()),
    createDirectoryAppSpace(createMemoryDirectory()),
  );
  spaces.current = space;
  state = createState(new Date(BASE_MS));
  saved = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetNavMemoryCache();
  resetRemovedBooksForTest();
  spaces.current = null;
});

async function openLocal() {
  const opened = await openDatabaseManuscript({
    filename: '道劍.db',
    bytes: await sampleDb('舊的正文'),
    diskFile: null,
    dispatch,
    env: { targets },
    store,
    now: new Date(BASE_MS),
  });
  return state.projects.find((item) => item.id === opened.id)!;
}

const contentOf = (id: string) => state.projects.find((item) => item.id === id)!.nodes[0]!.content;

describe('replaceProjectWithFileBytes', () => {
  it('換成原檔內容：本機內容換掉、先留備份、基準指紋與原檔把手記起來、改動標記清掉', async () => {
    const project = await openLocal();
    state = { ...state, saveMeta: { ...state.saveMeta, [project.id]: { ...state.saveMeta[project.id]!, dirtySinceFileSave: true } } };
    const fileBytes = await sampleDb('別台電腦改過的正文');
    const fp = (await fingerprintBytes(fileBytes))!;
    const file = diskFile();
    const replaced: string[] = [];
    await replaceProjectWithFileBytes({
      project,
      bytes: fileBytes,
      file,
      fingerprint: fp,
      localBytes: async () => sampleDb('這個裝置上現在的正文'),
      dispatch,
      env: { targets },
      store,
      onReplaced: (key) => replaced.push(key),
      now: new Date(BASE_MS + 1000),
    });
    expect(contentOf(project.id)).toBe('別台電腦改過的正文');
    expect(state.saveMeta[project.id]?.dirtySinceFileSave).toBe(false);
    expect(state.saveMeta[project.id]?.lastProjectSaveMs).toBeGreaterThan(0);
    expect(replaced).toEqual([project.id]);
    expect(saved.at(-1)).toEqual({ key: project.id, fp });
    expect(recallOpenFile(project.id)).toBe(file);
    expect(recallOpenFileFingerprint(project.id, file)).toBe(fp);
    // 備份在、內容是換之前的本機內容。
    const backup = await getBook(beforeFileUpdateKey(project.id));
    expect(backup).not.toBeNull();
    expect(backup!.bytes.byteLength).toBeGreaterThan(0);
    // 備份不是一本稿子；刪稿時一起刪。
    const listed = await loadStoredBooks(new Date(BASE_MS));
    expect(listed.map((book) => book.key)).toEqual([project.id]);
    await removeBook(project.id);
    expect(await getBook(beforeFileUpdateKey(project.id))).toBeNull();
  });

  it('換好後屬於被換掉內容的即時草稿被清掉（不會又蓋回去）', async () => {
    const project = await openLocal();
    writeLiveDraft(store, { projectId: project.id, chapterId: 'c1', text: '還沒併進去的字', at: 1 });
    expect(store.data.get(LIVE_DRAFT_KEY)).toBeTruthy();
    const fileBytes = await sampleDb('原檔正文');
    await replaceProjectWithFileBytes({
      project,
      bytes: fileBytes,
      file: diskFile(),
      fingerprint: 'fp',
      localBytes: async () => sampleDb('本機'),
      dispatch,
      env: { targets },
      store,
      onReplaced: () => undefined,
    });
    expect(store.data.get(LIVE_DRAFT_KEY) ?? '').toBe('');
  });

  it('原檔壞掉（解析失敗）：丟錯，稿子與 App 空間都不動，也沒有留下半套備份以外的東西', async () => {
    const project = await openLocal();
    const before = (await getBook(project.id))!.bytes;
    const snapshot = state;
    await expect(
      replaceProjectWithFileBytes({
        project,
        bytes: new Uint8Array([1, 2, 3, 4]),
        file: diskFile(),
        fingerprint: 'fp',
        localBytes: async () => sampleDb('本機'),
        dispatch,
        env: { targets },
        store,
        onReplaced: () => undefined,
      }),
    ).rejects.toBeTruthy();
    expect(state).toBe(snapshot);
    expect((await getBook(project.id))!.bytes).toEqual(before);
    expect(saved).toHaveLength(1); // 只有開稿那次
  });

  it('留不成本機備份：不換（丟錯），稿子維持原樣', async () => {
    const project = await openLocal();
    const snapshot = state;
    await expect(
      replaceProjectWithFileBytes({
        project,
        bytes: await sampleDb('原檔正文'),
        file: diskFile(),
        fingerprint: 'fp',
        localBytes: async () => {
          throw new Error('讀不出本機內容');
        },
        dispatch,
        env: { targets },
        store,
        onReplaced: () => undefined,
      }),
    ).rejects.toThrow();
    expect(state).toBe(snapshot);
    expect(contentOf(project.id)).toBe('舊的正文');
  });

  it('寫入新內容失敗：把原本的放回去再丟錯，畫面上的稿子不變', async () => {
    const project = await openLocal();
    const before = (await getBook(project.id))!.bytes;
    const realPut = space.put.bind(space);
    let failNext = true;
    space = { ...space, put: async (book) => {
      if (failNext && book.key === project.id) {
        failNext = false;
        throw new Error('磁碟滿了');
      }
      return realPut(book);
    } } as AppSpace;
    spaces.current = space;
    const snapshot = state;
    await expect(
      replaceProjectWithFileBytes({
        project,
        bytes: await sampleDb('原檔正文'),
        file: diskFile(),
        fingerprint: 'fp',
        localBytes: async () => sampleDb('本機'),
        dispatch,
        env: { targets },
        store,
        onReplaced: () => undefined,
      }),
    ).rejects.toThrow('磁碟滿了');
    expect(state).toBe(snapshot);
    expect((await getBook(project.id))!.bytes).toEqual(before);
  });

  it('原檔是另一本書（固定身分證不同）：不換', async () => {
    const project = await openLocal();
    await expect(
      replaceProjectWithFileBytes({
        project,
        bytes: await sampleDb('別本', 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'),
        file: diskFile(),
        fingerprint: 'fp',
        localBytes: async () => sampleDb('本機'),
        dispatch,
        env: { targets },
        store,
        onReplaced: () => undefined,
      }),
    ).rejects.toThrow();
    expect(contentOf(project.id)).toBe('舊的正文');
  });

  it('備份用的 putBook 不會被誤當成一本稿子載入（先放一份假備份）', async () => {
    const project = await openLocal();
    await putBook({ key: beforeFileUpdateKey(project.id), filename: 'x.db', title: 'x', bytes: await sampleDb('備份') });
    expect((await loadStoredBooks(new Date(BASE_MS))).map((book) => book.key)).toEqual([project.id]);
  });
});
