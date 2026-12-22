import { describe, expect, it, vi } from 'vitest';
import {
  FILE_UPDATE_NOT_FOUND,
  FILE_UPDATE_PERMISSION_DENIED,
  FILE_UPDATE_REPLACED,
  FILE_UPDATE_UNSAVED_NEW,
  FILE_UPDATE_UP_TO_DATE,
  FILE_UPDATE_UP_TO_DATE_LOCAL_DIRTY,
} from '../copy/fileUpdateCopy';
import type { DiskFile } from '../db/fileTarget';
import { sha256Hex } from '../db/fingerprint';
import { outcomeMessage } from '../screens/FileUpdateHost';
import { runFileUpdateCheck, type BothChoice, type FileCheckDeps } from './fileUpdateCheck';

const OLD = new Uint8Array([1, 2, 3]);
const NEW = new Uint8Array([4, 5, 6, 7]);

function fakeFile(opts: {
  bytes?: Uint8Array;
  readPerm?: 'granted' | 'prompt' | 'denied';
  requestResult?: 'granted' | 'denied';
  readError?: string;
}) {
  const calls = { query: 0, request: 0, read: 0, writeQuery: 0 };
  const file: DiskFile = {
    name: 'book.db',
    async read() {
      calls.read += 1;
      if (opts.readError) throw new DOMException('x', opts.readError);
      return opts.bytes ?? NEW;
    },
    async write() {},
    async queryPermission() {
      calls.writeQuery += 1;
      return 'prompt';
    },
    async requestPermission() {
      return 'denied';
    },
    async queryReadPermission() {
      calls.query += 1;
      return opts.readPerm ?? 'granted';
    },
    async requestReadPermission() {
      calls.request += 1;
      return opts.requestResult ?? 'granted';
    },
  };
  return { file, calls };
}

function setup(over: Partial<FileCheckDeps> & { both?: BothChoice; confirmReplace?: boolean; confirmDiscard?: boolean; saveAsOk?: boolean; pickAnswer?: boolean; picked?: DiskFile | null } = {}) {
  const log: string[] = [];
  const replaceWith = vi.fn(async () => {
    log.push('replace');
  });
  const deps: FileCheckDeps = {
    mode: 'manual',
    file: fakeFile({}).file,
    hasExternalFile: true,
    baseline: sha256Hex(OLD),
    isLocalDirty: () => false,
    sameContentAsLocal: async () => false,
    rememberBaseline: vi.fn(async () => undefined),
    saveAs: async () => {
      log.push('save-as');
      return over.saveAsOk ?? true;
    },
    replaceWith,
    ui: {
      confirmReplace: async () => {
        log.push('ask-B');
        return over.confirmReplace ?? true;
      },
      chooseBoth: async () => {
        log.push('ask-C');
        return over.both ?? 'cancel';
      },
      confirmDiscard: async () => {
        log.push('ask-discard');
        return over.confirmDiscard ?? true;
      },
      askPickFile: async () => {
        log.push('ask-pick');
        return over.pickAnswer ?? true;
      },
      pickFile: async () => over.picked ?? null,
    },
    ...over,
  };
  return { deps, log, replaceWith };
}

describe('情境 A：原檔沒變', () => {
  it('本機沒有未存改動：已是最新，不問、不換', async () => {
    const { deps, log, replaceWith } = setup({ baseline: sha256Hex(NEW) });
    const out = await runFileUpdateCheck(deps);
    expect(out).toEqual({ kind: 'up-to-date', localDirty: false });
    expect(outcomeMessage(out)).toBe(FILE_UPDATE_UP_TO_DATE);
    expect(log).toEqual([]);
    expect(replaceWith).not.toHaveBeenCalled();
  });
  it('本機有未存改動：說原檔沒更新、本機還有改動，不換', async () => {
    const { deps, replaceWith } = setup({ baseline: sha256Hex(NEW), isLocalDirty: () => true });
    const out = await runFileUpdateCheck(deps);
    expect(outcomeMessage(out)).toBe(FILE_UPDATE_UP_TO_DATE_LOCAL_DIRTY);
    expect(replaceWith).not.toHaveBeenCalled();
  });
});

describe('情境 B：原檔變了、本機沒有未存改動', () => {
  it('先問一次；同意才換（帶新指紋）', async () => {
    const { deps, log, replaceWith } = setup();
    const out = await runFileUpdateCheck(deps);
    expect(out).toEqual({ kind: 'replaced' });
    expect(outcomeMessage(out)).toBe(FILE_UPDATE_REPLACED);
    expect(log).toEqual(['ask-B', 'replace']);
    expect(replaceWith).toHaveBeenCalledWith(
      expect.objectContaining({ fingerprint: sha256Hex(NEW), discardingLocal: false }),
    );
  });
  it('按「先不要」：什麼都不動', async () => {
    const { deps, replaceWith } = setup({ confirmReplace: false });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'cancelled' });
    expect(replaceWith).not.toHaveBeenCalled();
  });
  it('換的時候失敗：回 replace-failed（本機稿子由 replaceWith 保證不動）', async () => {
    const { deps } = setup();
    deps.replaceWith = vi.fn(async () => {
      throw new Error('boom');
    });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'replace-failed' });
  });
});

describe('情境 C：兩邊都有改動', () => {
  const dirty = { isLocalDirty: () => true };
  it('保留本機：不換、不另存', async () => {
    const { deps, log } = setup({ ...dirty, both: 'keep' });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'kept-local' });
    expect(log).toEqual(['ask-C']);
  });
  it('取消：不動', async () => {
    const { deps, replaceWith } = setup({ ...dirty, both: 'cancel' });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'cancelled' });
    expect(replaceWith).not.toHaveBeenCalled();
  });
  it('先另存再換：另存成功才換，順序為另存→換', async () => {
    const { deps, log } = setup({ ...dirty, both: 'save-as-then-replace' });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'replaced' });
    expect(log).toEqual(['ask-C', 'save-as', 'replace']);
  });
  it('先另存再換：另存取消或失敗就停手，絕不覆蓋', async () => {
    const { deps, log, replaceWith } = setup({ ...dirty, both: 'save-as-then-replace', saveAsOk: false });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'cancelled' });
    expect(log).toEqual(['ask-C', 'save-as']);
    expect(replaceWith).not.toHaveBeenCalled();
  });
  it('換成檔案裡的內容：要再確認一次，確認才換（標記為換掉本機改動）', async () => {
    const { deps, log, replaceWith } = setup({ ...dirty, both: 'replace' });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'replaced' });
    expect(log).toEqual(['ask-C', 'ask-discard', 'replace']);
    expect(replaceWith).toHaveBeenCalledWith(expect.objectContaining({ discardingLocal: true }));
  });
  it('二次確認按取消：不換', async () => {
    const { deps, replaceWith } = setup({ ...dirty, both: 'replace', confirmDiscard: false });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'cancelled' });
    expect(replaceWith).not.toHaveBeenCalled();
  });
  it('判斷有沒有改動時拋錯：一律當作有改動（走情境 C，不是 B）', async () => {
    const { deps, log } = setup({
      both: 'cancel',
      isLocalDirty: () => {
        throw new Error('讀不到');
      },
    });
    await runFileUpdateCheck(deps);
    expect(log).toEqual(['ask-C']);
  });
});

describe('情境 D：讀不到、沒權限、沒記住、新建未存', () => {
  it('找不到原檔（NotFoundError）', async () => {
    const { file } = fakeFile({ readError: 'NotFoundError' });
    const { deps, replaceWith } = setup({ file });
    const out = await runFileUpdateCheck(deps);
    expect(out).toEqual({ kind: 'not-found' });
    expect(outcomeMessage(out)).toBe(FILE_UPDATE_NOT_FOUND);
    expect(replaceWith).not.toHaveBeenCalled();
  });
  it('使用者拒絕讀取權限', async () => {
    const { file } = fakeFile({ readPerm: 'prompt', requestResult: 'denied' });
    const out = await runFileUpdateCheck(setup({ file }).deps);
    expect(out).toEqual({ kind: 'permission-denied' });
    expect(outcomeMessage(out)).toBe(FILE_UPDATE_PERMISSION_DENIED);
  });
  it('在編輯器新建、還沒存成檔案：說沒有原檔可比', async () => {
    const out = await runFileUpdateCheck(setup({ file: null, hasExternalFile: false }).deps);
    expect(out).toEqual({ kind: 'unsaved-new' });
    expect(outcomeMessage(out)).toBe(FILE_UPDATE_UNSAVED_NEW);
  });
  it('還沒記住原檔：問要不要選；選了檔就用它比對（沒有基準，內容不同走確認，不默默覆蓋）', async () => {
    const { file } = fakeFile({});
    const { deps, log, replaceWith } = setup({ file: null, picked: file, baseline: null });
    const out = await runFileUpdateCheck(deps);
    expect(log).toEqual(['ask-pick', 'ask-B', 'replace']);
    expect(out).toEqual({ kind: 'replaced' });
    expect(replaceWith).toHaveBeenCalledTimes(1);
  });
  it('還沒記住原檔：不選（取消）就什麼都不動', async () => {
    const { deps, replaceWith } = setup({ file: null, pickAnswer: false });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'cancelled' });
    expect(replaceWith).not.toHaveBeenCalled();
  });
  it('選檔視窗按取消：不動', async () => {
    const { deps } = setup({ file: null, picked: null });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'cancelled' });
  });
});

describe('讀取權限：只查 read，不碰 readwrite', () => {
  it('manual：先 queryRead；沒權限才 requestRead；全程沒用到寫入權限那組', async () => {
    const { file, calls } = fakeFile({ readPerm: 'prompt' });
    await runFileUpdateCheck(setup({ file, baseline: sha256Hex(NEW) }).deps);
    expect(calls).toMatchObject({ query: 1, request: 1, writeQuery: 0 });
  });
  it('已有讀取權限：不再 request', async () => {
    const { file, calls } = fakeFile({});
    await runFileUpdateCheck(setup({ file, baseline: sha256Hex(NEW) }).deps);
    expect(calls.request).toBe(0);
  });
});

describe('quiet（點最近開啟的稿子開稿）', () => {
  it('已記住原檔但沒讀取權限：不 request、不讀檔、回 needs-permission', async () => {
    const { file, calls } = fakeFile({ readPerm: 'prompt' });
    const out = await runFileUpdateCheck(setup({ file, mode: 'quiet' }).deps);
    expect(out).toEqual({ kind: 'needs-permission' });
    expect(calls).toMatchObject({ request: 0, read: 0 });
  });
  it('沒記住原檔：什麼都不做、不問', async () => {
    const { deps, log } = setup({ file: null, mode: 'quiet' });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'nothing-to-check' });
    expect(log).toEqual([]);
  });
  it('原檔沒變：安靜通過；只有本機有改：也不跳任何視窗', async () => {
    const { deps, log } = setup({ mode: 'quiet', baseline: sha256Hex(NEW), isLocalDirty: () => true });
    expect(await runFileUpdateCheck(deps)).toEqual({ kind: 'up-to-date', localDirty: true });
    expect(log).toEqual([]);
  });
  it('原檔有變：走情境 B／C 的視窗', async () => {
    const b = setup({ mode: 'quiet' });
    await runFileUpdateCheck(b.deps);
    expect(b.log[0]).toBe('ask-B');
    const c = setup({ mode: 'quiet', isLocalDirty: () => true });
    await runFileUpdateCheck(c.deps);
    expect(c.log[0]).toBe('ask-C');
  });
});

describe('舊紀錄沒有基準指紋', () => {
  it('內容確認一致：補寫基準指紋、走情境 A，不問', async () => {
    const { deps, log } = setup({ baseline: null, sameContentAsLocal: async () => true });
    const out = await runFileUpdateCheck(deps);
    expect(out).toEqual({ kind: 'up-to-date', localDirty: false });
    expect(deps.rememberBaseline).toHaveBeenCalledWith(expect.anything(), sha256Hex(NEW));
    expect(log).toEqual([]);
  });
  it('內容不同：走確認視窗，不默默覆蓋，也不補基準', async () => {
    const { deps, log } = setup({ baseline: null });
    await runFileUpdateCheck({ ...deps, ui: { ...deps.ui, confirmReplace: async () => { log.push('ask-B'); return false; } } });
    expect(log).toEqual(['ask-B']);
    expect(deps.rememberBaseline).not.toHaveBeenCalled();
  });
  it('比對時拋錯（無法確認）：一律走確認視窗', async () => {
    const { deps, log } = setup({
      baseline: null,
      sameContentAsLocal: async () => {
        throw new Error('壞了');
      },
    });
    await runFileUpdateCheck(deps);
    expect(log[0]).toBe('ask-B');
  });
  it('無基準又有本機改動：走情境 C', async () => {
    const { deps, log } = setup({ baseline: null, isLocalDirty: () => true });
    await runFileUpdateCheck(deps);
    expect(log[0]).toBe('ask-C');
  });
});
