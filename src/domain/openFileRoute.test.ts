/**
 * WO-177：開檔分流。支援 picker 就走 picker（含 Windows 桌面）；不支援才走 file input。
 * （WO-123 曾讓 Windows 桌面改走 input，導致 Windows 第一次開稿記不住原檔位置。）node 環境，不依賴 jsdom。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decideOpenRoute, dispatchOpen } from './openFileRoute';

describe('decideOpenRoute／dispatchOpen', () => {
  function run(canPick: boolean) {
    const calls = { picker: 0, input: 0 };
    const route = dispatchOpen({
      canPick,
      runPicker: () => {
        calls.picker += 1;
      },
      clickInput: () => {
        calls.input += 1;
      },
    });
    return { route, calls };
  }

  it('支援 picker：走 picker 一次、input 為 0（Windows Edge／Chrome 也一樣，不再看平台）', () => {
    const { route, calls } = run(true);
    expect(route).toBe('picker');
    expect(calls).toEqual({ picker: 1, input: 0 });
  });

  it('不支援 picker（手機等）：走 input 一次、picker 為 0', () => {
    const { route, calls } = run(false);
    expect(route).toBe('input');
    expect(calls).toEqual({ picker: 0, input: 1 });
    expect(decideOpenRoute({ canPick: false })).toBe('input');
  });

  it('分派是同步的：呼叫回來時動作已經執行（留在點擊的有效操作時機內）', () => {
    let fired = false;
    dispatchOpen({ canPick: true, runPicker: () => { fired = true; }, clickInput: () => undefined });
    expect(fired).toBe(true);
  });

  it('不再有 Windows 判斷：路由檔裡沒有平台或 UA 的程式', () => {
    const route = readFileSync('src/domain/openFileRoute.ts', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(route).not.toMatch(/userAgent|platform|navigator|isWindowsDesktop/);
  });
});

describe('hook 真的接上同一個決策、所有入口共用', () => {
  const src = (path: string) => readFileSync(path, 'utf8');

  it('useOpenManuscriptFile 用 dispatchOpen；picker 只在 runPicker 裡呼叫；叫不起 picker 才退回 input', () => {
    const hook = src('src/screens/useOpenManuscriptFile.tsx');
    expect(hook).toContain("from '../domain/openFileRoute'");
    expect(hook).toContain('dispatchOpen({');
    expect(hook).toContain('canPick: canPickLocalFiles(),');
    expect(hook).not.toContain('readBrowserRouteEnv');
    expect(hook).not.toContain('if (canPickLocalFiles())');
    expect(hook.match(/\.openWithPicker\(\{ askDuplicate \}\)/g)?.length).toBe(1);
    expect(hook).toMatch(/runPicker: \(\) => \{[\s\S]*?\.openWithPicker\(\{ askDuplicate \}\)[\s\S]*?clickInput:/);
    expect(hook).not.toMatch(/showOpenFilePicker\s*\(/);
    expect(hook).toContain('error instanceof OpenPickerUnavailableError');
    expect(hook).toContain('clickInput: () => inputRef.current?.click(),');
    expect(hook).toContain('data-testid="open-db"');
    expect(hook).toContain('.importFile(file, null, { askDuplicate })');
  });

  it('首頁、檔案頁、再看一次都經過共用 hook，自己不碰 picker', () => {
    for (const file of ['src/screens/HomeScreen.tsx', 'src/screens/FilesScreen.tsx', 'src/screens/WelcomeRevisitScreen.tsx']) {
      const text = src(file);
      expect(text).toContain('useOpenManuscriptFile()');
      expect(text).not.toContain('showOpenFilePicker');
      expect(text).not.toContain('openWithPicker');
    }
    const tour = src('src/screens/WelcomeTour.tsx');
    expect(tour).not.toContain('openWithPicker');
    expect(tour).not.toContain('showOpenFilePicker');
  });

  it('canPickLocalFiles 沒有被改成看平台（存檔能力與手機分流不受影響）', () => {
    const disk = src('src/db/browserDisk.ts');
    const fn = disk.slice(disk.indexOf('export function canPickLocalFiles'), disk.indexOf('export function diskFileFromHandle'));
    expect(fn).not.toMatch(/userAgent|platform|navigator|openFileRoute/);
  });

  it('開檔路徑仍不索取寫入權限', () => {
    const disk = src('src/db/browserDisk.ts');
    const pick = disk.slice(disk.indexOf('export async function pickExistingDatabase'), disk.indexOf('async function pickSaveOnce'));
    expect(pick).not.toContain('requestPermission');
    expect(pick).not.toContain('queryPermission');
    expect(src('src/screens/useOpenManuscriptFile.tsx')).not.toContain('requestPermission');
  });
});
