/**
 * WO-158 第 3 段：存檔失敗訊息分流成三句（只用【範例】假稿與記憶體假檔）。
 * 六個出口對照：
 *   出口 1、2：saveNotice 的 write-failed、invalid-database
 *   出口 3、4、5：手動存檔（applySaveOutcome 帶確認、runManualSaveProject 的 catch、另存的 catch）
 *   出口 6、7：自動存檔兩處（write-failed／invalid-database 與 catch）
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AUTOSAVE_FAILED_TOAST,
  SAVE_FAIL_STASH_OK,
  SAVE_FAIL_STASH_UNSURE,
} from '../copy/userFacing';
import { createMemoryTargetStore, type DiskFile } from '../db/fileTarget';
import { forgetOpenFile, rememberOpenFile } from '../db/openFileMemory';
import { saveNotice, type SaveEnvironment, type SaveOutcome } from '../db/saveProject';
import { expectVersionsConsistent, releaseNote } from '../testing/versionGuard';
import {
  applySaveOutcome,
  createState,
  executeBackgroundAutoSave,
  manuscriptBytesOn,
  reduce,
  runManualSaveProject,
  toastDurationMs,
  type Action,
  type SampleState,
} from './sampleStore';
import { firstFileNode } from './testing/firstFile';

const SENTENCE_OK = '存檔失敗。稿件目前仍在 APP 暫存空間。';
const SENTENCE_UNSURE = '存檔沒成功，請先別關掉頁面，按「立刻暫存稿子」後再試一次';
const SENTENCE_AUTO = '自動存檔沒成功，請按「儲存專案」再試一次';

const NOW_MS = Date.parse('2026-12-07T10:00:00+08:00');
const touchedIds: string[] = [];

afterEach(() => {
  for (const bookId of touchedIds.splice(0)) forgetOpenFile(bookId);
});

class FakeDisk implements DiskFile {
  bytes = new Uint8Array([1, 2, 3]);
  failWritesRemaining = 0;
  constructor(readonly name: string) {}
  async read(): Promise<Uint8Array> {
    return this.bytes.slice();
  }
  async write(next: Uint8Array): Promise<void> {
    if (this.failWritesRemaining > 0) {
      this.failWritesRemaining -= 1;
      throw new Error('模擬磁碟寫入失敗');
    }
    this.bytes = next.slice();
  }
  async queryPermission(): Promise<'granted' | 'prompt' | 'denied'> {
    return 'granted';
  }
  async requestPermission(): Promise<'granted' | 'denied'> {
    return 'granted';
  }
}

function makeEnv(file: DiskFile | null, verifyFails = false, pickThrows = false): SaveEnvironment {
  return {
    canPickFiles: true,
    targets: createMemoryTargetStore(),
    verify: async () => {
      if (verifyFails) throw new Error('模擬匯出檔不合法');
    },
    pickSaveLocation: async () => {
      if (pickThrows) throw new Error('模擬選存檔位置時出錯');
      return file;
    },
    share: async () => 'cancelled',
  };
}

function makeProjectState(id: string): { state: SampleState; chapterId: string } {
  let state = createState(new Date(NOW_MS));
  state = reduce(state, { type: 'add-project', id, title: '【範例】存檔失敗用字測試', shape: 'novel', startedMs: NOW_MS });
  state = reduce(state, { type: 'focus-project', id });
  const project = state.projects.find((p) => p.id === id)!;
  return { state, chapterId: firstFileNode(project.nodes)!.id };
}

async function runManual(input: {
  id: string;
  disk: FakeDisk;
  verifyFails?: boolean;
  snapshotThrows?: boolean;
  stashFlagBroken?: boolean;
  onSavedThrows?: boolean;
  pickThrows?: boolean;
}): Promise<{ outcome: SaveOutcome | null; toasts: string[] }> {
  touchedIds.push(input.id);
  let { state } = makeProjectState(input.id);
  const toasts: string[] = [];
  const dispatch = (action: Action) => {
    if (action.type === 'toast' && action.message) toasts.push(action.message);
    state = reduce(state, action);
  };
  const inflight: { current: { kind: 'auto' | 'manual'; projectId: string; promise: Promise<unknown> } | null } = {
    current: null,
  };
  const outcome = await runManualSaveProject({
    getState: () => state,
    dispatch,
    env: makeEnv(input.disk, input.verifyFails ?? false, input.pickThrows ?? false),
    inflight,
    lastSavedRevById: {},
    onSaved: () => {
      if (input.onSavedThrows) throw new Error('模擬存完後的後續步驟出錯');
    },
    isStashFailed: () => input.stashFlagBroken ?? false,
    snapshot: async (s, p) => {
      if (input.snapshotThrows) throw new Error('模擬 App 暫存空間寫入失敗');
      return { key: p.dbKey ?? p.id, bytes: await manuscriptBytesOn(s, p, null) };
    },
    store: null,
  });
  return { outcome, toasts };
}

describe('WO-158 三句常數字面', () => {
  it('三句一字不差，且失敗提示停留 5 秒', () => {
    expect(SAVE_FAIL_STASH_OK).toBe(SENTENCE_OK);
    expect(SAVE_FAIL_STASH_UNSURE).toBe(SENTENCE_UNSURE);
    expect(AUTOSAVE_FAILED_TOAST).toBe(SENTENCE_AUTO);
    expect(toastDurationMs(SAVE_FAIL_STASH_UNSURE)).toBe(5000);
    expect(toastDurationMs(AUTOSAVE_FAILED_TOAST)).toBe(5000);
  });
});

describe('WO-158 出口 1、2：saveNotice 的 write-failed、invalid-database', () => {
  const failures: SaveOutcome[] = [
    { kind: 'write-failed', restored: true },
    { kind: 'write-failed', restored: false },
    { kind: 'invalid-database' },
  ];
  it('不帶參數＝不確定，一律第二句；restored 不影響句子', () => {
    for (const outcome of failures) {
      expect(saveNotice(outcome)).toBe(SENTENCE_UNSURE);
      expect(saveNotice(outcome, {})).toBe(SENTENCE_UNSURE);
      expect(saveNotice(outcome, { stashConfirmed: false })).toBe(SENTENCE_UNSURE);
    }
  });
  it('帶 stashConfirmed: true 才是第一句；restored 不影響句子', () => {
    for (const outcome of failures) {
      expect(saveNotice(outcome, { stashConfirmed: true })).toBe(SENTENCE_OK);
    }
  });
});

describe('WO-158 出口 3：手動存檔 applySaveOutcome／另存', () => {
  it('另存流程沒有確認資訊，write-failed 與 invalid-database 走第二句；有帶確認才第一句', () => {
    for (const outcome of [{ kind: 'write-failed', restored: true }, { kind: 'invalid-database' }] as SaveOutcome[]) {
      const noInfo: string[] = [];
      applySaveOutcome((a) => void (a.type === 'toast' && noInfo.push(a.message ?? '')), 'p1', outcome, 'save-as', {
        localStashOk: false,
      });
      expect(noInfo).toEqual([SENTENCE_UNSURE]);
      const confirmed: string[] = [];
      applySaveOutcome((a) => void (a.type === 'toast' && confirmed.push(a.message ?? '')), 'p1', outcome, 'save', {
        stashConfirmed: true,
      });
      expect(confirmed).toEqual([SENTENCE_OK]);
    }
  });
});

describe('WO-158 出口 4：runManualSaveProject 的結果與 catch', () => {
  it('write-failed、這一次暫存確認成功 → 第一句', async () => {
    const disk = new FakeDisk('範例-a.db');
    disk.failWritesRemaining = 1;
    const { outcome, toasts } = await runManual({ id: 'p-1765072800001', disk });
    expect(outcome?.kind).toBe('write-failed');
    expect(toasts).toEqual([SENTENCE_OK]);
  });

  it('write-failed、舊的暫存旗標是壞的，但這一次暫存確認成功 → 第一句', async () => {
    const disk = new FakeDisk('範例-b.db');
    disk.failWritesRemaining = 1;
    const { outcome, toasts } = await runManual({ id: 'p-1765072800002', disk, stashFlagBroken: true });
    expect(outcome?.kind).toBe('write-failed');
    expect(toasts).toEqual([SENTENCE_OK]);
  });

  it('invalid-database、已走到暫存且成功（驗證檔案才失敗）→ 第一句', async () => {
    const disk = new FakeDisk('範例-c.db');
    const { outcome, toasts } = await runManual({ id: 'p-1765072800003', disk, verifyFails: true });
    expect(outcome).toEqual({ kind: 'invalid-database' });
    expect(toasts).toEqual([SENTENCE_OK]);
  });

  it('invalid-database、暫存這一次失敗 → 第二句', async () => {
    const disk = new FakeDisk('範例-d.db');
    const { outcome, toasts } = await runManual({ id: 'p-1765072800004', disk, snapshotThrows: true });
    expect(outcome).toEqual({ kind: 'invalid-database' });
    expect(toasts).toEqual([SENTENCE_UNSURE]);
  });

  it('invalid-database、沒走到暫存（沒傳確認資訊）→ 第二句', () => {
    expect(saveNotice({ kind: 'invalid-database' })).toBe(SENTENCE_UNSURE);
  });

  it('catch：暫存已確認成功 → 第一句', async () => {
    const disk = new FakeDisk('範例-e.db');
    const { outcome, toasts } = await runManual({ id: 'p-1765072800005', disk, onSavedThrows: true });
    expect(outcome).toBeNull();
    expect(toasts[toasts.length - 1]).toBe(SENTENCE_OK);
  });

  it('catch：還沒走到暫存就出錯（選存檔位置時出錯）→ 第二句', async () => {
    const disk = new FakeDisk('範例-f.db');
    const { outcome, toasts } = await runManual({ id: 'p-1765072800006', disk, pickThrows: true });
    expect(outcome).toBeNull();
    expect(toasts).toEqual([SENTENCE_UNSURE]);
  });
});

describe('WO-158 出口 5：另存專案流程的 catch', () => {
  it('一律第二句，不再依暫存旗標切換', () => {
    const source = readFileSync(new URL('./sampleStore.tsx', import.meta.url), 'utf8');
    expect(source).toMatch(/message:\s*SAVE_FAIL_STASH_UNSURE,\s*\/\/ WO-158：另存/);
    expect(source).toMatch(/applySaveOutcome\(dispatch, project\.id, outcome, 'save-as', \{ localStashOk \}\)/);
  });
});

describe('WO-158 出口 6、7：自動存檔一律第三句', () => {
  async function runAuto(input: {
    id: string;
    disk?: FakeDisk;
    verifyFails?: boolean;
    snapshotThrows?: boolean;
  }): Promise<{ outcome: unknown; toasts: string[] }> {
    touchedIds.push(input.id);
    const { state: initState, chapterId } = makeProjectState(input.id);
    let state = reduce(initState, { type: 'record-project-save', projectId: input.id, atMs: NOW_MS });
    state = reduce(state, { type: 'commit-text', projectId: input.id, nodeId: chapterId, text: '【範例】自動存檔失敗用字' });
    const toasts: string[] = [];
    const dispatch = (action: Action) => {
      if (action.type === 'toast' && action.message) toasts.push(action.message);
      state = reduce(state, action);
    };
    const env = makeEnv(input.disk ?? null, input.verifyFails ?? false);
    if (input.disk) {
      await env.targets.save(input.id, { filename: input.disk.name, file: input.disk });
      rememberOpenFile(input.id, input.disk);
    }
    const outcome = await executeBackgroundAutoSave({
      projectId: input.id,
      getState: () => state,
      dispatch,
      env,
      getStatus: () => 'active',
      lastSavedRevById: {},
      inflight: { current: null },
      isPreviouslyFailed: () => false,
      onSaved: () => {},
      onNeedsPermission: () => {},
      onFailed: () => {},
      onNoHandle: () => {},
      snapshot: async (s, p) => {
        if (input.snapshotThrows) throw new Error('模擬 App 暫存空間寫入失敗');
        return { key: p.dbKey ?? p.id, bytes: await manuscriptBytesOn(s, p, null) };
      },
      store: null,
    });
    return { outcome, toasts };
  }

  it('write-failed → 第三句', async () => {
    const disk = new FakeDisk('範例-g.db');
    disk.failWritesRemaining = 1;
    const { outcome, toasts } = await runAuto({ id: 'p-1765072800011', disk });
    expect(outcome).toMatchObject({ kind: 'write-failed' });
    expect(toasts).toEqual([SENTENCE_AUTO]);
  });

  it('invalid-database → 第三句', async () => {
    const { outcome, toasts } = await runAuto({ id: 'p-1765072800012', verifyFails: true });
    expect(outcome).toEqual({ kind: 'invalid-database' });
    expect(toasts).toEqual([SENTENCE_AUTO]);
  });

  it('catch（暫存／建檔步驟出錯）→ 第三句', async () => {
    const { outcome, toasts } = await runAuto({ id: 'p-1765072800013', snapshotThrows: true });
    expect(outcome).toEqual({ kind: 'write-failed', restored: false });
    expect(toasts).toEqual([SENTENCE_AUTO]);
  });

  it('自動存檔函式裡完全沒有手動存檔的兩句，不看暫存狀態', () => {
    const source = readFileSync(new URL('./sampleStore.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('export async function executeBackgroundAutoSave');
    const end = source.indexOf('\nexport ', start + 10);
    const body = source.slice(start, end === -1 ? undefined : end);
    expect(body).not.toContain('SAVE_FAIL_STASH_OK');
    expect(body).not.toContain('SAVE_FAIL_STASH_UNSURE');
    expect(body.split('AUTOSAVE_FAILED_TOAST').length - 1).toBe(2);
  });
});

describe('WO-158 不留舊的打包票說法', () => {
  function listSourceFiles(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        listSourceFiles(full, out);
      } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
        out.push(full);
      }
    }
    return out;
  }

  it('src 非測試檔：「稿件目前仍在 APP 暫存空間」只在第一句常數；舊說法與舊名稱不再出現', () => {
    const srcDir = new URL('..', import.meta.url).pathname;
    const files = listSourceFiles(srcDir);
    const oldNames = [
      ['SAVE_PARTIAL', 'FAIL'].join('_'),
      ['SAVE_FATAL', 'FAIL'].join('_'),
      ['SAVE_AND_STASH', 'FAIL'].join('_'),
    ];
    let promiseCount = 0;
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      promiseCount += text.split('稿件目前仍在 APP 暫存空間').length - 1;
      expect(text, `${file} 不該再有舊說法`).not.toContain('稿件仍在 APP 暫存空間');
      for (const name of oldNames) {
        expect(text, `${file} 不該再有舊名稱 ${name}`).not.toContain(name);
      }
    }
    expect(promiseCount).toBe(1);
    const copy = readFileSync(new URL('../copy/userFacing.ts', import.meta.url), 'utf8');
    expect(copy).toContain(`export const SAVE_FAIL_STASH_OK = '${SENTENCE_OK}';`);
  });
});

describe('WO-158 升版 0.20.1', () => {
  it('版號一致，且更新說明只有一句', () => {
    expectVersionsConsistent();
    expect(releaseNote('0.20.1').items).toEqual(['存檔沒成功時的提示更準確了']);
  });
});
