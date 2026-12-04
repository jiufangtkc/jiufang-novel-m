import { describe, expect, it } from 'vitest';
import { formatLastExportLabel, formatClockTime, latestSaveTimestamp, usableFileTimeMs } from './saveClock';

describe('WO-152 usableFileTimeMs', () => {
  it('有限且大於 0 的 number 才可用；很接近現在也可用', () => {
    expect(usableFileTimeMs(1)).toBe(1);
    expect(usableFileTimeMs(1_764_468_000_000)).toBe(1_764_468_000_000);
    expect(usableFileTimeMs(Date.now())).not.toBeNull();
  });

  it('0、NaN、負數、無限大、非數字都視為讀不到', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, '123', {}]) {
      expect(usableFileTimeMs(bad)).toBeNull();
    }
  });
});

describe('存檔時間顯示', () => {
  it('今天另存會寫「今天 HH:MM」', () => {
    const now = new Date('2026-03-15T14:00:00');
    const stamp = new Date('2026-03-15T09:05:00').getTime();
    expect(formatLastExportLabel(stamp, now)).toBe('今天 09:05');
  });

  it('從沒另存過', () => {
    expect(formatLastExportLabel(null)).toBe('還沒另存過');
  });

  it('非今天的另存會用月日與星期', () => {
    const now = new Date('2026-10-29T14:00:00');
    const stamp = new Date('2026-07-02T09:05:00').getTime();
    expect(formatLastExportLabel(stamp, now)).toBe('7月2日（四） 09:05');
  });

  it('最後存檔取自動與手動較晚者', () => {
    expect(
      latestSaveTimestamp({ lastAutoSaveMs: 100, lastManualSaveMs: 200 }),
    ).toBe(200);
  });

  it('時間補零', () => {
    expect(formatClockTime(new Date('2026-01-01T08:03:00'))).toBe('08:03');
  });
});
