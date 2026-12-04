import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDirectoryAppSpace,
  createMemoryDirectory,
  createMirroredSpace,
  type AppSpace,
} from '../db/appSpace';
import { diskFileFromHandle, pickExistingDatabase } from '../db/browserDisk';
import type { TargetStore } from '../db/fileTarget';
import { writeBookBytes } from '../db/library';
import type { FileProjectInfo } from '../db/projectFile';
import { resetRemovedBooksForTest } from '../db/removedBooks';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SaveHeaderStatus } from '../components/SaveHeaderStatus';
import {
  hasSavedExternalFile,
  lastExternalFileSaveMs,
  resolveAutoSaveStatus,
  resolveHeaderSaveDisplay,
} from '../domain/autoSave';
import { RELEASE_NOTES } from '../data/whatsNew';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import type { DuplicateChoice, DuplicateOpenInfo } from '../domain/duplicateOpen';
import { formatLastProjectSave, latestEditTimestamp } from '../domain/saveClock';
import { createDeviceOnlyProbe } from './deviceOnlyContent';
import { resetNavMemoryCache } from './navMemory';
import { removeProjectFromDevice } from './removeFromDevice';
import {
  applySaveOutcome,
  createState,
  openDatabaseManuscript,
  reduce,
  type Action,
  type SampleState,
} from './sampleStore';

// WO-152：開檔真正載入後，「上次存檔」改採所選檔的修改時間（File.lastModified）。
// 只用程式組出的範例位元組與測試用 File／把手；不碰任何真實稿件或 .db。

const spaces = vi.hoisted(() => ({ current: null as AppSpace | null }));
vi.mock('../db/browserSpace', () => ({ appSpace: async () => spaces.current! }));

const UUID_A = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const BASE_MS = Date.parse('2026-11-27T04:00:00Z');
/** 這個裝置較舊的存檔時間（11/29 21:28 臺北時間）與雲端檔較新的修改時間（11/30 10:18）。 */
const OLD_DEVICE_MS = Date.parse('2026-11-29T13:28:00Z');
const NEW_FILE_MS = Date.parse('2026-11-30T02:18:00Z');

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

function fakeInfo(title: string): FileProjectInfo {
  return {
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
  };
}

async function sampleDb(title: string, text: string, uuid?: string): Promise<Uint8Array> {
  return writeBookBytes(
    null,
    fakeInfo(title),
    [{ id: 'c1', type: 'file', title: '第一章　', progress: 'Draft', content: text }],
    [],
    [],
    undefined,
    undefined,
    uuid ? { bookUuid: uuid, createdAtMs: BASE_MS, originBookUuid: null } : undefined,
  );
}

let store: ReturnType<typeof memoryStore>;
let state: SampleState;
let tick: number;

const targets: TargetStore = {
  async save() {},
  async load() {
    return null;
  },
  async remove() {},
};

beforeEach(() => {
  store = memoryStore();
  vi.stubGlobal('localStorage', store);
  resetNavMemoryCache();
  resetRemovedBooksForTest();
  spaces.current = createMirroredSpace(
    createDirectoryAppSpace(createMemoryDirectory()),
    createDirectoryAppSpace(createMemoryDirectory()),
  );
  state = createState(new Date(BASE_MS));
  tick = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetNavMemoryCache();
  resetRemovedBooksForTest();
  spaces.current = null;
});

const dispatch = (action: Action) => {
  state = reduce(state, action);
};

async function removeOld(id: string): Promise<boolean> {
  const project = state.projects.find((item) => item.id === id);
  if (!project) return false;
  const done = await removeProjectFromDevice({
    project,
    store,
    removeCopy: (key) => spaces.current!.remove(key),
    removeTarget: async () => undefined,
  });
  if (!done) return false;
  dispatch({ type: 'remove-project', id });
  return true;
}

function openOnce(
  bytes: Uint8Array,
  fileModifiedMs: unknown,
  ask?: (info: DuplicateOpenInfo) => Promise<DuplicateChoice>,
) {
  tick += 1;
  return openDatabaseManuscript({
    filename: '測試稿.db',
    bytes,
    diskFile: null,
    fileModifiedMs: fileModifiedMs as number | null | undefined,
    dispatch,
    env: { targets },
    store,
    now: new Date(BASE_MS + tick * 1000),
    ...(ask
      ? {
          getState: () => state,
          askDuplicate: ask,
          removeOld,
          deviceOnly: createDeviceOnlyProbe(store),
        }
      : {}),
  });
}

function metaOf(id: string) {
  return state.saveMeta[id];
}

/** 寫作頁頁首的單一狀態：以既有解析函式算出來，與畫面同一條路。 */
function headerOf(id: string) {
  const meta = metaOf(id);
  const lastFileSaveMs = lastExternalFileSaveMs(meta);
  return {
    kind: resolveHeaderSaveDisplay({
      isSample: false,
      autoSaveStatus: 'unsupported',
      staleDays: null,
      lastFileSaveMs,
    }),
    lastFileSaveMs,
  };
}

describe('WO-152：開檔採用檔案修改時間', () => {
  it('帶已知 lastModified 載入後，lastProjectSaveMs 等於該時間，寫作頁顯示「上次存檔」且文字與 formatLastProjectSave 一致', async () => {
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const opened = (await openOnce(bytes, NEW_FILE_MS))!;
    expect(metaOf(opened.id)?.lastProjectSaveMs).toBe(NEW_FILE_MS);
    const header = headerOf(opened.id);
    expect(header.kind).toBe('time');
    expect(header.lastFileSaveMs).toBe(NEW_FILE_MS);
    const now = new Date(NEW_FILE_MS + 3 * 24 * 3600 * 1000);
    expect(formatLastProjectSave(header.lastFileSaveMs, now)).toBe(formatLastProjectSave(NEW_FILE_MS, now));
    // 首頁「上次編輯」跟著走（沒有更新的暫存時，就是檔案時間）。
    expect(latestEditTimestamp(metaOf(opened.id))).toBe(NEW_FILE_MS);
  });

  it('用 File 組出已知 lastModified，與 importFile 傳入的欄位同一來源', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], '測試稿.db', { lastModified: NEW_FILE_MS });
    expect(file.lastModified).toBe(NEW_FILE_MS);
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const opened = (await openOnce(bytes, file.lastModified))!;
    expect(metaOf(opened.id)?.lastProjectSaveMs).toBe(NEW_FILE_MS);
  });

  it('取代：這個裝置原本有較舊的 lastProjectSaveMs，真正載入較新檔後改為檔案時間', async () => {
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const first = (await openOnce(bytes, OLD_DEVICE_MS))!;
    expect(metaOf(first.id)?.lastProjectSaveMs).toBe(OLD_DEVICE_MS);
    const newer = await sampleDb('測試稿', '正文乙', UUID_A);
    const second = (await openOnce(newer, NEW_FILE_MS, async () => 'replace'))!;
    expect(metaOf(second.id)?.lastProjectSaveMs).toBe(NEW_FILE_MS);
    expect(lastExternalFileSaveMs(metaOf(second.id))).toBe(NEW_FILE_MS);
    expect(latestEditTimestamp(metaOf(second.id))).toBe(NEW_FILE_MS);
  });

  it('只有較舊暫存時間時，載入較新檔後「上次編輯」改為檔案時間', async () => {
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const first = (await openOnce(bytes, null))!;
    dispatch({ type: 'record-manual-save', projectId: first.id, atMs: OLD_DEVICE_MS });
    expect(latestEditTimestamp(metaOf(first.id))).toBe(OLD_DEVICE_MS);
    const newer = await sampleDb('測試稿', '正文乙', UUID_A);
    const second = (await openOnce(newer, NEW_FILE_MS, async () => 'replace'))!;
    expect(latestEditTimestamp(metaOf(second.id))).toBe(NEW_FILE_MS);
  });

  it.each([0, Number.NaN, -5, Number.POSITIVE_INFINITY, undefined, null, '1700000000000'])(
    '讀不到可用時間（%s）：不覆寫既有 saveMeta；原本沒有外部存檔時間就仍是「還沒存成檔案」',
    async (bad) => {
      const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
      const fresh = (await openOnce(bytes, bad))!;
      expect(metaOf(fresh.id)?.lastProjectSaveMs ?? null).toBeNull();
      expect(headerOf(fresh.id).kind).toBe('unsaved');
    },
  );

  it('讀不到可用時間時，沿用這個裝置原有的 lastProjectSaveMs', async () => {
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const first = (await openOnce(bytes, OLD_DEVICE_MS))!;
    // 沒傳 askDuplicate 的舊行為：再開一份、舊的不動；第二份讀不到時間不得動到第一份。
    await openOnce(bytes, 0);
    expect(metaOf(first.id)?.lastProjectSaveMs).toBe(OLD_DEVICE_MS);
    expect(lastExternalFileSaveMs(metaOf(first.id))).toBe(OLD_DEVICE_MS);
  });

  it('取代且新檔讀不到時間：留下來的稿沿用舊稿原本的存檔時間與另存時間，不變成「還沒存成檔案」', async () => {
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const first = (await openOnce(bytes, OLD_DEVICE_MS))!;
    dispatch({ type: 'record-export', projectId: first.id, atMs: OLD_DEVICE_MS + 60_000 });
    const newer = await sampleDb('測試稿', '正文乙', UUID_A);
    for (const bad of [0, Number.NaN, undefined]) {
      const kept = (await openOnce(newer, bad, async () => 'replace'))!;
      expect(state.projects.some((project) => project.id === kept.id)).toBe(true);
      expect(metaOf(kept.id)?.lastProjectSaveMs).toBe(OLD_DEVICE_MS);
      expect(metaOf(kept.id)?.lastExportMs).toBe(OLD_DEVICE_MS + 60_000);
      expect(headerOf(kept.id).kind).toBe('time');
    }
  });

  it('取代且新檔有可用時間：仍以新檔時間為準，不被舊時間蓋過', async () => {
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const first = (await openOnce(bytes, NEW_FILE_MS + 3_600_000))!;
    expect(metaOf(first.id)?.lastProjectSaveMs).toBe(NEW_FILE_MS + 3_600_000);
    const older = await sampleDb('測試稿', '正文乙', UUID_A);
    const kept = (await openOnce(older, NEW_FILE_MS, async () => 'replace'))!;
    expect(metaOf(kept.id)?.lastProjectSaveMs).toBe(NEW_FILE_MS);
    // 寫作頁「上次存檔」實際採用的值也必須是新檔時間
    expect(lastExternalFileSaveMs(metaOf(kept.id))).toBe(NEW_FILE_MS);
  });

  it('取代較早的備份且新檔有可用時間：舊稿較晚的另存時間不得帶到新稿，寫作頁採用新檔時間', async () => {
    const bytes = await sampleDb('測試稿', '正文甲（中午另存的更新版）', UUID_A);
    const first = (await openOnce(bytes, NEW_FILE_MS))!;
    const lateExport = NEW_FILE_MS + 3_600_000;
    dispatch({ type: 'record-export', projectId: first.id, atMs: lateExport });
    expect(lastExternalFileSaveMs(metaOf(first.id))).toBe(lateExport);
    // 較早的備份：內容不同，對不上另存指紋
    const backup = await sampleDb('測試稿', '正文乙（上午備份）', UUID_A);
    const backupMs = NEW_FILE_MS - 7_200_000;
    const kept = (await openOnce(backup, backupMs, async () => 'replace'))!;
    expect(kept.id).not.toBe(first.id);
    expect(metaOf(kept.id)?.lastProjectSaveMs).toBe(backupMs);
    expect(metaOf(kept.id)?.lastExportMs ?? null).not.toBe(lateExport);
    expect(lastExternalFileSaveMs(metaOf(kept.id))).toBe(backupMs);
    expect(headerOf(kept.id).lastFileSaveMs).toBe(backupMs);
  });

  it('很接近現在的修改時間仍採用，不因此丟棄', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NEW_FILE_MS + 1000);
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const opened = (await openOnce(bytes, NEW_FILE_MS + 500))!;
    expect(metaOf(opened.id)?.lastProjectSaveMs).toBe(NEW_FILE_MS + 500);
  });

  it('open-existing 與 cancel：既有稿的 saveMeta 不被剛選檔的修改時間改寫', async () => {
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const first = (await openOnce(bytes, OLD_DEVICE_MS))!;
    const before = { ...metaOf(first.id)! };

    const kept = (await openOnce(bytes, NEW_FILE_MS, async () => 'open-existing'))!;
    expect(kept.id).toBe(first.id);
    expect(metaOf(first.id)).toEqual(before);
    expect(metaOf(first.id)?.lastProjectSaveMs).toBe(OLD_DEVICE_MS);

    const cancelled = await openOnce(bytes, NEW_FILE_MS, async () => 'cancel');
    expect(cancelled).toBeNull();
    expect(metaOf(first.id)).toEqual(before);
  });

  it('這個裝置自己儲存或另存成功後，時間改為當下，不被開檔時的舊 lastModified 卡住', async () => {
    vi.useFakeTimers();
    const bytes = await sampleDb('測試稿', '正文甲', UUID_A);
    const opened = (await openOnce(bytes, NEW_FILE_MS))!;
    const saveAt = NEW_FILE_MS + 5 * 3600 * 1000;
    vi.setSystemTime(saveAt);
    applySaveOutcome(dispatch, opened.id, { kind: 'saved', filename: 'a.db' } as never, 'save');
    expect(metaOf(opened.id)?.lastProjectSaveMs).toBe(saveAt);
    const exportAt = saveAt + 60_000;
    vi.setSystemTime(exportAt);
    applySaveOutcome(dispatch, opened.id, { kind: 'saved-as', filename: 'b.db' } as never, 'save-as');
    expect(metaOf(opened.id)?.lastExportMs).toBe(exportAt);
    expect(metaOf(opened.id)?.lastProjectSaveMs).toBe(saveAt);
    expect(lastExternalFileSaveMs(metaOf(opened.id))).toBe(exportAt);
  });

  it('尚未對應外部檔的新稿仍是「還沒存成檔案」', () => {
    const meta = {
      lastAutoSaveMs: OLD_DEVICE_MS,
      lastManualSaveMs: OLD_DEVICE_MS,
      lastExportMs: null,
      lastProjectSaveMs: null,
    };
    const lastFileSaveMs = lastExternalFileSaveMs(meta);
    expect(lastFileSaveMs).toBeNull();
    expect(
      resolveHeaderSaveDisplay({
        isSample: false,
        autoSaveStatus: 'unsupported',
        staleDays: null,
        lastFileSaveMs,
      }),
    ).toBe('unsaved');
  });
});

describe('WO-152 必修 1：恢復自動存檔與過期提醒不遮住檔案時間', () => {
  it('電腦有寫回能力、權限待授予或被拒時，開檔寫入時間後狀態是 needs-permission；入口仍在，時間另有一行', () => {
    const hasSavedFile = hasSavedExternalFile({ lastProjectSaveMs: NEW_FILE_MS, lastExportMs: null });
    expect(hasSavedFile).toBe(true);
    for (const permission of ['prompt', 'denied'] as const) {
      const status = resolveAutoSaveStatus({
        canPickFiles: true,
        isSample: false,
        removed: false,
        hasSavedFile,
        needsNewName: false,
        permission,
        lastAutoSaveFailed: false,
      });
      expect(status).toBe('needs-permission');
      // 頁首判定仍是「恢復自動存檔」（入口不拿掉），檔案時間由 EditorPane 緊鄰另列一行。
      expect(
        resolveHeaderSaveDisplay({
          isSample: false,
          autoSaveStatus: status,
          staleDays: null,
          lastFileSaveMs: NEW_FILE_MS,
        }),
      ).toBe('needs-permission');
    }
    const html = renderToStaticMarkup(
      createElement(SaveHeaderStatus, {
        kind: 'needs-permission',
        canPickFiles: true,
        lastFileSaveMs: NEW_FILE_MS,
        autoSaveActive: false,
        lastSaveWasAuto: false,
        onResumeAutoSave: () => undefined,
        onSave: () => undefined,
      }),
    );
    expect(html).toContain('data-save-header-kind="needs-permission"');
    const timeHtml = renderToStaticMarkup(
      createElement(SaveHeaderStatus, {
        kind: 'time',
        canPickFiles: true,
        lastFileSaveMs: NEW_FILE_MS,
        autoSaveActive: false,
        lastSaveWasAuto: false,
        onResumeAutoSave: () => undefined,
        onSave: () => undefined,
        now: new Date(NEW_FILE_MS),
      }),
    );
    expect(timeHtml).toContain('上次存檔');
    expect(timeHtml).toContain(formatLastProjectSave(NEW_FILE_MS, new Date(NEW_FILE_MS)));
  });

  it('staleDays 不為 null 且已有檔案時間：過期提醒規則不變，時間文字另列', () => {
    expect(
      resolveHeaderSaveDisplay({
        isSample: false,
        autoSaveStatus: 'active',
        staleDays: 4,
        lastFileSaveMs: NEW_FILE_MS,
      }),
    ).toBe('stale');
    const editor = readFileSync(new URL('../screens/EditorPane.tsx', import.meta.url), 'utf8');
    expect(editor).toContain("(headerKind === 'stale' || headerKind === 'needs-permission') && lastFileSaveMs != null");
    expect(editor).toContain('<StaleSaveReminder days={staleDays} onSave={saveFromReminder} />');
    expect(editor).toContain('onResumeAutoSave={() => void actions.resumeAutoSave?.()}');
  });

  it('沒有寫回能力（iOS）時仍是 unsupported，不因有檔案時間偽裝成可自動寫回', () => {
    expect(
      resolveAutoSaveStatus({
        canPickFiles: false,
        isSample: false,
        removed: false,
        hasSavedFile: true,
        needsNewName: false,
        permission: 'granted',
        lastAutoSaveFailed: false,
      }),
    ).toBe('unsupported');
  });

  it('更嚴重的狀態（衝突、暫存失敗、自動存檔失敗）優先順序不變，不另列時間', () => {
    for (const autoSaveStatus of ['conflict', 'failed'] as const) {
      expect(
        resolveHeaderSaveDisplay({ isSample: false, autoSaveStatus, staleDays: 4, lastFileSaveMs: NEW_FILE_MS }),
      ).toBe(autoSaveStatus);
    }
    expect(
      resolveHeaderSaveDisplay({
        isSample: false,
        autoSaveStatus: 'active',
        staleDays: null,
        lastFileSaveMs: NEW_FILE_MS,
        stashFailed: true,
      }),
    ).toBe('stash-failed');
  });
});

describe('WO-152：開檔兩條路都帶到修改時間', () => {
  const BYTES = new Uint8Array([83, 81, 76, 105, 116, 101]);

  function handleWith(lastModified: number | undefined) {
    return {
      name: '假稿.db',
      async getFile() {
        return {
          lastModified,
          async arrayBuffer() {
            return BYTES.slice().buffer;
          },
        };
      },
      async queryPermission() {
        return 'prompt';
      },
      async requestPermission() {
        return 'granted';
      },
    } as unknown as FileSystemFileHandle;
  }

  it('pickExistingDatabase 帶出 handle.getFile() 的 lastModified，位元組與把手不變', async () => {
    const handle = handleWith(NEW_FILE_MS);
    vi.stubGlobal('window', {
      showOpenFilePicker: async () => [handle],
      showSaveFilePicker: async () => undefined,
    });
    const picked = await pickExistingDatabase();
    expect(picked?.lastModified).toBe(NEW_FILE_MS);
    expect(Array.from(picked!.bytes)).toEqual(Array.from(BYTES));
    expect((picked!.file as unknown as { sourceHandle: unknown }).sourceHandle).toBe(handle);
    expect(diskFileFromHandle(handle).name).toBe('假稿.db');
  });

  it('sampleStore 兩條路（importFile 的 file.lastModified、openWithPicker 的 picked.lastModified）都傳給開檔流程', () => {
    const src = readFileSync(new URL('./sampleStore.tsx', import.meta.url), 'utf8');
    expect(src).toContain('fileModifiedMs: file.lastModified');
    expect(src).toContain('fileModifiedMs: picked.lastModified');
    expect(src).toContain('usableFileTimeMs(input.fileModifiedMs)');
  });

  it('沒有改 .db 結構：開檔寫入只走既有 record-project-save，沒有新增寫入檔案的程式', () => {
    const src = readFileSync(new URL('./sampleStore.tsx', import.meta.url), 'utf8');
    const open = src.slice(src.indexOf('async function openAndAttachBook'), src.indexOf('export async function runManualSaveProject'));
    expect(open).toContain("type: 'record-project-save'");
    expect(open).not.toMatch(/writeBookBytes|writeFileProject/);
  });
});

describe('WO-152：版號與改版說明', () => {
  it('版號已升 0.17.0（WO-153）、schema 仍 14、0.16.2 的改版說明移到第二筆且 0.16.1 逐字保留', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      version: string;
    };
    const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8')) as {
      version: string;
      packages: { '': { version: string } };
    };
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe('0.17.0');
    expect(lock.packages[''].version).toBe('0.17.0');
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
    expect(RELEASE_NOTES[1]).toEqual({
      version: '0.16.2',
      items: [
        '寫作頁的「上次存檔」、首頁的「上次編輯」，在你開啟一份稿子檔後，會改成顯示這份檔最後被存過的時間，不再只記住這個裝置自己上次存檔的時間。請用「開啟稿子」選那份檔才會更新；只從最近清單點進去，不會自己去對雲端。',
      ],
    });
    expect(RELEASE_NOTES[2]).toEqual({
      version: '0.16.1',
      items: [
        '在 iPhone、iPad 加到主畫面的 App 裡，頂部狀態列改成獨立一條，不再把書名、章名和右上按鈕蓋成黑黑的。修好上線後，請把主畫面上的圖示刪掉，再從 Safari 加一次，新設定才會生效。',
      ],
    });
  });

  it('新增用字不含常見簡體字與中國用語（「准」「只」是繁體也常用，不列入）', () => {
    const top = RELEASE_NOTES[1]!.items.join('');
    for (const char of '这个们还开关说么为见后从两乐书页应当发会来对样储时间转') {
      expect(top.includes(char)).toBe(false);
    }
    for (const word of ['软件', '默认', '视频', '内存', '缓存']) expect(top.includes(word)).toBe(false);
  });
});
