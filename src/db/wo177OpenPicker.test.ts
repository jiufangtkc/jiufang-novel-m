/**
 * WO-177：Windows 開稿直接用 showOpenFilePicker 記住原檔把手；讀取權限只查 read；AbortError 安靜結束。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canPickLocalFiles, diskFileFromHandle, OpenPickerUnavailableError, pickExistingDatabase } from './browserDisk';

const BYTES = new Uint8Array([83, 81, 76, 105, 116, 101]);
const WIN_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36 Edg/157.0.0.0';

function handle(modes: string[]) {
  return {
    name: '道劍.db',
    async getFile() {
      return { lastModified: 1, async arrayBuffer() { return BYTES.slice().buffer; } };
    },
    async queryPermission(descriptor: { mode: string }) {
      modes.push(`query:${descriptor.mode}`);
      return descriptor.mode === 'read' ? 'granted' : 'prompt';
    },
    async requestPermission(descriptor: { mode: string }) {
      modes.push(`request:${descriptor.mode}`);
      return 'granted';
    },
  } as unknown as FileSystemFileHandle;
}

afterEach(() => vi.unstubAllGlobals());

describe('Windows Edge／Chrome 開稿：直接用 showOpenFilePicker 並記住把手', () => {
  it('UA 是 Windows 也照樣呼叫 picker，回傳的 file 帶著把手（directoryHint／sourceHandle）', async () => {
    vi.stubGlobal('navigator', { userAgent: WIN_EDGE, userAgentData: { platform: 'Windows', mobile: false } });
    const picker = vi.fn(async () => [handle([])]);
    vi.stubGlobal('window', { showOpenFilePicker: picker, showSaveFilePicker: async () => undefined });
    expect(canPickLocalFiles()).toBe(true);
    const picked = await pickExistingDatabase();
    expect(picker).toHaveBeenCalledTimes(1);
    expect(picked?.bytes).toEqual(BYTES);
    expect((picked?.file as { sourceHandle?: unknown }).sourceHandle).toBeDefined();
  });

  it('按取消（AbortError）：安靜回 null，不丟錯', async () => {
    vi.stubGlobal('window', {
      showOpenFilePicker: async () => {
        throw new DOMException('取消', 'AbortError');
      },
      showSaveFilePicker: async () => undefined,
    });
    await expect(pickExistingDatabase()).resolves.toBeNull();
  });

  it('叫不起選檔視窗（SecurityError／NotAllowedError）：丟 OpenPickerUnavailableError，讓呼叫端退回 file input', async () => {
    for (const name of ['SecurityError', 'NotAllowedError']) {
      vi.stubGlobal('window', {
        showOpenFilePicker: async () => {
          throw new DOMException('不行', name);
        },
        showSaveFilePicker: async () => undefined,
      });
      await expect(pickExistingDatabase()).rejects.toBeInstanceOf(OpenPickerUnavailableError);
    }
  });

  it('其他錯誤照舊丟出，不當成「叫不起來」', async () => {
    vi.stubGlobal('window', {
      showOpenFilePicker: async () => {
        throw new Error('別的錯');
      },
      showSaveFilePicker: async () => undefined,
    });
    await expect(pickExistingDatabase()).rejects.toThrow('別的錯');
  });

  it('選到檔之後讀檔的錯（例如 NotAllowedError）不會被誤判成「叫不起選檔視窗」', async () => {
    const bad = {
      name: 'x.db',
      async getFile() {
        throw new DOMException('讀不到', 'NotAllowedError');
      },
    } as unknown as FileSystemFileHandle;
    vi.stubGlobal('window', { showOpenFilePicker: async () => [bad], showSaveFilePicker: async () => undefined });
    await expect(pickExistingDatabase()).rejects.not.toBeInstanceOf(OpenPickerUnavailableError);
  });
});

describe('讀取權限：queryPermission／requestPermission 帶 { mode: "read" }', () => {
  it('queryReadPermission 與 requestReadPermission 只用 read；寫入那組仍是 readwrite', async () => {
    const modes: string[] = [];
    const file = diskFileFromHandle(handle(modes));
    expect(await file.queryReadPermission?.()).toBe('granted');
    expect(await file.requestReadPermission?.()).toBe('granted');
    expect(modes).toEqual(['query:read', 'request:read']);
    modes.length = 0;
    expect(await file.queryPermission()).toBe('prompt');
    expect(await file.requestPermission()).toBe('granted');
    expect(modes).toEqual(['query:readwrite', 'request:readwrite']);
  });
});
