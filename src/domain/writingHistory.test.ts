import { describe, expect, it } from 'vitest';
import { emptyWritingLog } from './writingLog';
import { clockTime, recordWriting, writingTrend } from './writingHistory';

const day = (date: string, words: number, seconds: number) => ({
  ...emptyWritingLog(1, date), word_count: words, duration: seconds,
});

describe('詳細寫作紀錄', () => {
  it('最近八週從週一開始，跨年、空週、翻頁與月初都依寫作日加總', () => {
    const rows = [
      day('2026-12-20', 10, 10),
      day('2026-12-31', 100, 600),
      day('2027-01-03', 20, 60),
      day('2027-01-04', 1, 30),
    ];
    const weeks = writingTrend(rows, '2027-01-05', '週');
    expect(weeks).toHaveLength(8);
    expect(weeks.slice(-3)).toEqual([
      { start: '2026-12-21', end: '2026-12-27', words: 0, seconds: 0, days: 0 },
      { start: '2026-12-28', end: '2027-01-03', words: 120, seconds: 660, days: 2 },
      { start: '2027-01-04', end: '2027-01-10', words: 1, seconds: 30, days: 1 },
    ]);
    expect(writingTrend(rows, '2027-01-05', '週', 1).at(-1)?.end).toBe('2026-11-15');
    const months = writingTrend(rows, '2027-01-05', '月');
    expect(months).toHaveLength(6);
    expect(months.slice(-2)).toEqual([
      { start: '2026-12-01', end: '2026-12-31', words: 110, seconds: 610, days: 2 },
      { start: '2027-01-01', end: '2027-01-31', words: 21, seconds: 90, days: 2 },
    ]);
  });

  it('停筆剛好三十分鐘接著算，超過才分段，章名相同按章節代號分開累加', () => {
    const row = day('2026-12-28', 0, 0);
    const at = Date.parse('2026-12-28T01:00Z');
    const first = { id: 'a', title: '範例章節' };
    const next = { ...first, id: 'b' };
    row.details = recordWriting(row, first, 2, at);
    row.details = recordWriting(row, next, 6, at + 1_800_000);
    row.details = recordWriting(row, first, 5, at + 3_600_001);
    expect(row.details.chapters.map((item) => item.words)).toEqual([7, 6]);
    expect(row.details.sessions).toEqual([
      { start: at, end: at + 1_800_000 },
      { start: at + 3_600_001, end: at + 3_600_001 },
    ]);
    expect(clockTime(at)).toBe('09:00');
  });
});
