/**
 * WO-177 初審後第 1 輪修正：
 * 1. 先另存再換：另存換發新 UUID 後，仍要能以「檢查開始時的原稿身分證」換回原檔。
 * 2. 沒有基準指紋時的內容比對：卡片、書本資訊、UUID、不明附加表都要算進去。
 * 3. 取代前備份要保留位置記憶裡未存的卡片草稿，備份寫不進去就擋住取代。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDirectoryAppSpace,
  createMemoryDirectory,
  createMirroredSpace,
  type AppSpace,
} from '../db/appSpace';
import { BOOK_META_TABLE } from '../db/bookMeta';
import { createMemoryTargetStore, type DiskFile } from '../db/fileTarget';
import { fingerprintBytes } from '../db/fingerprint';
import {
  beforeFileUpdateDraftsKey,
  beforeFileUpdateKey,
  getBook,
  loadStoredBooks,
  readBookBytes,
  removeBook,
  writeBookBytes,
} from '../db/library';
import { recallOpenFile, recallOpenFileFingerprint } from '../db/openFileMemory';
import type { FileCard, FileProjectInfo } from '../db/projectFile';
import { resetRemovedBooksForTest } from '../db/removedBooks';
import type { SaveEnvironment } from '../db/saveProject';
import { openMemoryDb } from '../db/wasmDb';
import { decodeCardDrafts } from './deviceOnlyContent';
import { emptyNavMemory, readNavMemory, resetNavMemoryCache, writeNavMemory } from './navMemory';
import {
  createState,
  fileSameAsLocalBook,
  openDatabaseManuscript,
  reduce,
  replaceProjectWithFileBytes,
  runSaveProjectAs,
  verifyBytesForSave,
  type Action,
  type SampleState,
} from './sampleStore';

const spaces = vi.hoisted(() => ({ current: null as AppSpace | null }));
vi.mock('../db/browserSpace', () => ({ appSpace: async () => spaces.current! }));

const UUID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const OTHER_UUID = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e';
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

const baseInfo = (over: Partial<FileProjectInfo> = {}): FileProjectInfo => ({
  title: '道劍',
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
  ...over,
});

const card = (id: string, title: string): FileCard => ({
  id,
  parent_id: null,
  category: 'character',
  title,
  content: `${title}的設定`,
  color: 'none',
  is_collapsed: 0,
  sort_order: 0,
});

function makeDb(opts: { text?: string; uuid?: string; cards?: FileCard[]; info?: Partial<FileProjectInfo> } = {}) {
  return writeBookBytes(
    null,
    baseInfo(opts.info),
    [{ id: 'c1', type: 'file', title: '第一章　', progress: 'Draft', content: opts.text ?? '舊的正文' }],
    opts.cards ?? [],
    [],
    undefined,
    undefined,
    { bookUuid: opts.uuid ?? UUID, createdAtMs: BASE_MS, originBookUuid: null },
  );
}

class FakeDisk implements DiskFile {
  bytes: Uint8Array;
  writes = 0;
  constructor(readonly name: string, initial: Uint8Array) {
    this.bytes = initial.slice();
  }
  async read() {
    return this.bytes.slice();
  }
  async write(next: Uint8Array) {
    this.writes += 1;
    this.bytes = next.slice();
  }
  async queryPermission(): Promise<'granted'> {
    return 'granted';
  }
  async requestPermission(): Promise<'granted'> {
    return 'granted';
  }
}

let store: ReturnType<typeof memoryStore>;
let space: AppSpace;
let state: SampleState;
const targets = createMemoryTargetStore();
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
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetNavMemoryCache();
  resetRemovedBooksForTest();
  spaces.current = null;
});

async function openLocal(bytes: Uint8Array, disk: DiskFile | null = null) {
  const opened = await openDatabaseManuscript({
    filename: '道劍.db',
    bytes,
    diskFile: disk,
    dispatch,
    env: { targets },
    store,
    now: new Date(BASE_MS),
  });
  return state.projects.find((item) => item.id === opened.id)!;
}
const projectOf = (id: string) => state.projects.find((item) => item.id === id)!;

describe('必修 1：先另存再換', () => {
  async function savedAsScenario() {
    const origBytes = await makeDb();
    const diskOrig = new FakeDisk('道劍.db', origBytes);
    const diskBranch = new FakeDisk('道劍-另存.db', new Uint8Array());
    const saveTargets = createMemoryTargetStore();
    const env: SaveEnvironment = {
      canPickFiles: true,
      targets: saveTargets,
      verify: verifyBytesForSave,
      pickSaveLocation: async () => diskBranch,
      share: async () => 'shared',
    };
    const opened = await openDatabaseManuscript({
      filename: diskOrig.name,
      bytes: origBytes,
      diskFile: diskOrig,
      dispatch,
      env,
      store,
      now: new Date(BASE_MS),
    });
    const original = projectOf(opened.id);
    const originalIdentity = {
      bookUuid: original.bookUuid,
      bookCreatedAtMs: original.bookCreatedAtMs,
      originBookUuid: original.originBookUuid,
      bookMetaPersisted: original.bookMetaPersisted,
    };
    const saved = await runSaveProjectAs({ state, getState: () => state, project: original, dispatch, env, preparedBytes: null });
    expect(saved.outcome.kind).toBe('saved-as');
    // WO-137：另存換發新 UUID，並把目前稿子的 target 指到另存出的新檔。
    expect(projectOf(opened.id).bookUuid).not.toBe(UUID);
    expect((await saveTargets.load(opened.id))?.file).toBe(diskBranch);
    return { env, diskOrig, diskBranch, saveTargets, opened, originalIdentity };
  }

  it('另存成功後帶原稿身分證可換回原檔；身分證、target、把手與指紋都回到原檔，另存檔不被覆寫', async () => {
    const { env, diskOrig, diskBranch, saveTargets, opened, originalIdentity } = await savedAsScenario();
    const branchBytes = diskBranch.bytes.slice();
    const branchWrites = diskBranch.writes;
    const newBytes = await makeDb({ text: '別台電腦改過的正文' });
    const fp = (await fingerprintBytes(newBytes))!;
    await replaceProjectWithFileBytes({
      project: projectOf(opened.id),
      originalIdentity,
      bytes: newBytes,
      file: diskOrig,
      fingerprint: fp,
      localBytes: async () => makeDb({ text: '另存後的本機' }),
      dispatch,
      env,
      store,
      onReplaced: () => undefined,
    });
    const after = projectOf(opened.id);
    expect(after.nodes[0]!.content).toBe('別台電腦改過的正文');
    expect(after.bookUuid).toBe(UUID);
    expect(after.bookMetaPersisted).toBe(true);
    expect((await saveTargets.load(opened.id))?.file).toBe(diskOrig);
    expect((await saveTargets.load(opened.id))?.lastKnownFingerprint).toBe(fp);
    expect(recallOpenFile(opened.id)).toBe(diskOrig);
    expect(recallOpenFileFingerprint(opened.id, diskOrig)).toBe(fp);
    expect(diskBranch.writes).toBe(branchWrites);
    expect(Array.from(diskBranch.bytes)).toEqual(Array.from(branchBytes));
    expect((await getBook(opened.id))!.bookUuid).toBe(UUID);
  });

  it('對照：不帶原稿身分證（拿另存後的新證去驗）會被當成另一本而拒絕——這就是本輪修掉的根因', async () => {
    const { env, diskOrig, opened } = await savedAsScenario();
    await expect(
      replaceProjectWithFileBytes({
        project: projectOf(opened.id),
        bytes: await makeDb({ text: '別台電腦改過的正文' }),
        file: diskOrig,
        fingerprint: 'fp',
        localBytes: async () => makeDb(),
        dispatch,
        env,
        store,
        onReplaced: () => undefined,
      }),
    ).rejects.toThrow('原檔和這份稿子不是同一本');
  });
});

describe('必修 2：沒有基準指紋時的內容比對', () => {
  async function check(fileBytes: Uint8Array, localBytes?: Uint8Array) {
    const project = await openLocal(localBytes ?? (await makeDb({ cards: [card('k1', '甲')] })));
    return fileSameAsLocalBook({ bytes: fileBytes, state, project });
  }

  it('內容與 UUID 完全一致 → true', async () => {
    expect(await check(await makeDb({ cards: [card('k1', '甲')] }))).toBe(true);
  });
  it('只有卡片不同（人物卡）→ false', async () => {
    expect(await check(await makeDb({ cards: [card('k1', '甲'), card('k2', '乙')] }))).toBe(false);
  });
  it('只有卡片內容改字 → false', async () => {
    expect(await check(await makeDb({ cards: [{ ...card('k1', '甲'), content: '改過' }] }))).toBe(false);
  });
  it('只有寫作目標（info）不同 → false', async () => {
    expect(await check(await makeDb({ cards: [card('k1', '甲')], info: { dailyTargetWordCount: 3000 } }))).toBe(false);
  });
  it('只有簡介不同 → false', async () => {
    expect(await check(await makeDb({ cards: [card('k1', '甲')], info: { logline: '新簡介' } }))).toBe(false);
  });
  it('正文相同但已持久化的 bookUuid 不同 → false', async () => {
    expect(await check(await makeDb({ cards: [card('k1', '甲')], uuid: OTHER_UUID }))).toBe(false);
  });
  it('正文不同 → false', async () => {
    expect(await check(await makeDb({ cards: [card('k1', '甲')], text: '別的字' }))).toBe(false);
  });
  it('原檔身分證是較新版本（newer-revision）→ false', async () => {
    const bytes = await makeDb({ cards: [card('k1', '甲')] });
    const db = await openMemoryDb(bytes);
    let newer: Uint8Array;
    try {
      db.sql.run(`UPDATE ${BOOK_META_TABLE} SET format_revision = 2`);
      newer = db.exportBytes();
    } finally {
      db.close();
    }
    expect((await readBookBytes('x.db', newer, 'x')).bookMeta?.kind).toBe('newer-revision');
    expect(await check(newer)).toBe(false);
  });
  it('原檔身分證損壞（corrupt）→ false', async () => {
    const bytes = await makeDb({ cards: [card('k1', '甲')] });
    const db = await openMemoryDb(bytes);
    let broken: Uint8Array;
    try {
      db.sql.run(`UPDATE ${BOOK_META_TABLE} SET book_uuid = 'not-a-uuid'`);
      broken = db.exportBytes();
    } finally {
      db.close();
    }
    expect((await readBookBytes('x.db', broken, 'x')).bookMeta?.kind).toBe('corrupt');
    expect(await check(broken)).toBe(false);
  });
});

describe('必修 3：取代前備份保留未存的卡片草稿', () => {
  const drafts = {
    k1: { title: '甲（編輯中）', content: '還沒按完成的字', color: 'red' },
    ev1: { title: '事件', content: '事件內容', color: 'none', storyTime: '第三年春', chapterId: 'c1' },
  };
  async function openWithDrafts() {
    const project = await openLocal(await makeDb({ cards: [card('k1', '甲')] }));
    writeNavMemory(project.id, { ...emptyNavMemory(), drafts }, store);
    return project;
  }
  const run = (project: ReturnType<typeof projectOf>, local: () => Promise<Uint8Array>, bytes: Promise<Uint8Array>) =>
    bytes.then((fileBytes) =>
      replaceProjectWithFileBytes({
        project,
        bytes: fileBytes,
        file: new FakeDisk('道劍.db', fileBytes),
        fingerprint: 'fp',
        localBytes: local,
        dispatch,
        env: { targets },
        store,
        onReplaced: () => undefined,
      }),
    );

  it('草稿完整存進備份（含 storyTime、chapterId），正文備份可重新解析；備份不混入書單、刪稿一併清除', async () => {
    const project = await openWithDrafts();
    const localBytes = await makeDb({ text: '本機現在的正文', cards: [card('k1', '甲')] });
    await run(project, async () => localBytes, makeDb({ text: '原檔正文' }));
    // 取代成功後位置記憶已清掉，但備份留著原樣。
    expect(readNavMemory(project.id, store).drafts).toEqual({});
    const draftBackup = await getBook(beforeFileUpdateDraftsKey(project.id));
    expect(decodeCardDrafts(draftBackup!.bytes)).toEqual({ [project.id]: drafts });
    const textBackup = await getBook(beforeFileUpdateKey(project.id));
    const parsed = await readBookBytes('b.db', textBackup!.bytes, 'b');
    expect(parsed.tree[0]!.content).toBe('本機現在的正文');
    expect(parsed.cards.map((item) => item.id)).toEqual(['k1']);
    expect((await loadStoredBooks(new Date(BASE_MS))).map((book) => book.key)).toEqual([project.id]);
    await removeBook(project.id);
    expect(await getBook(beforeFileUpdateKey(project.id))).toBeNull();
    expect(await getBook(beforeFileUpdateDraftsKey(project.id))).toBeNull();
  });

  it('沒有卡片草稿時不留草稿備份，也清掉上次舊的', async () => {
    const project = await openLocal(await makeDb());
    await space.put({ key: beforeFileUpdateDraftsKey(project.id), filename: 'old.json', title: 'x', bytes: new Uint8Array([1]) });
    await run(project, async () => makeDb(), makeDb({ text: '原檔正文' }));
    expect(await getBook(beforeFileUpdateDraftsKey(project.id))).toBeNull();
  });

  function failPutFor(match: (key: string) => boolean) {
    const realPut = space.put.bind(space);
    space = { ...space, put: async (book) => {
      if (match(book.key)) throw new Error('備份寫不進去');
      return realPut(book);
    } } as AppSpace;
    spaces.current = space;
  }

  it('beforeupdate- 內容備份寫入失敗：擋住取代，稿子、App 空間與位置記憶都不動', async () => {
    const project = await openWithDrafts();
    const before = (await getBook(project.id))!.bytes;
    const snapshot = state;
    failPutFor((key) => key === beforeFileUpdateKey(project.id));
    await expect(run(project, async () => makeDb(), makeDb({ text: '原檔正文' }))).rejects.toThrow('備份寫不進去');
    expect(state).toBe(snapshot);
    expect((await getBook(project.id))!.bytes).toEqual(before);
    expect(readNavMemory(project.id, store).drafts).toEqual(drafts);
  });

  it('草稿備份寫入失敗：同樣擋住取代，位置記憶的草稿還在', async () => {
    const project = await openWithDrafts();
    const before = (await getBook(project.id))!.bytes;
    const snapshot = state;
    failPutFor((key) => key === beforeFileUpdateDraftsKey(project.id));
    await expect(run(project, async () => makeDb(), makeDb({ text: '原檔正文' }))).rejects.toThrow('備份寫不進去');
    expect(state).toBe(snapshot);
    expect((await getBook(project.id))!.bytes).toEqual(before);
    expect(readNavMemory(project.id, store).drafts).toEqual(drafts);
  });
});
