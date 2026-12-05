import { describe, expect, it } from 'vitest';
import { RELEASE_NOTES } from '../data/whatsNew';
import { expectReleaseNoteOrder, expectVersionsConsistent, releaseNote } from './versionGuard';

/**
 * WO-157：「目前版號是否一致」只在這個檔檢查。
 * 升版時改 package.json、package-lock.json、src/data/whatsNew.ts 三處，這裡不必改。
 */
describe('WO-157 版本號集中檢查', () => {
  it('package.json、package-lock.json（最上層與 packages[""]）、APP_VERSION、改版說明最新一筆版號一致', () => {
    expectVersionsConsistent();
  });

  it('改版說明版號嚴格由新到舊遞減、沒有重複', () => {
    expectReleaseNoteOrder([]);
  });

  it('最新一筆改版說明有內容，每一筆都至少一條、沒有空白條目', () => {
    const latest = RELEASE_NOTES[0];
    expect(latest).toBeDefined();
    expect(latest!.items.length).toBeGreaterThan(0);
    for (const note of RELEASE_NOTES) {
      expect(note.items.length, `${note.version} 沒有條目`).toBeGreaterThan(0);
      for (const item of note.items) expect(item.trim().length, `${note.version} 有空白條目`).toBeGreaterThan(0);
    }
  });

  it('releaseNote 以版號查找；找不到會丟出清楚的錯誤', () => {
    const latest = RELEASE_NOTES[0]!;
    expect(releaseNote(latest.version)).toBe(latest);
    expect(() => releaseNote('9.9.9')).toThrow(/找不到版號 9\.9\.9/);
  });

  it('expectReleaseNoteOrder 會擋住順序顛倒與不存在的版號', () => {
    const [newest, second] = RELEASE_NOTES;
    expectReleaseNoteOrder([newest!.version, second!.version]);
    expect(() => expectReleaseNoteOrder([second!.version, newest!.version])).toThrow();
    expect(() => expectReleaseNoteOrder(['9.9.9'])).toThrow();
  });
});
