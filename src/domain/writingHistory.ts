import { addDays, TAIPEI_OFFSET_MS } from './dailyGoal';
import type { WritingLogRow } from './writingLog';

export interface WritingDetails {
  chapters: { id: string; title: string; words: number }[];
  sessions: { start: number; end: number }[];
  partial?: boolean;
}

export function recordWriting(
  row: WritingLogRow,
  chapter: { id: string; title: string },
  delta: number,
  atMs: number,
): WritingDetails {
  const chapters = [...(row.details?.chapters ?? [])];
  const index = chapters.findIndex((item) => item.id === chapter.id);
  const words = (chapters[index]?.words ?? 0) + delta;
  const entry = { id: chapter.id, title: chapter.title, words };
  if (index < 0) chapters.push(entry);
  else chapters[index] = entry;

  const sessions = [...(row.details?.sessions ?? [])];
  const last = sessions.at(-1);
  if (last && atMs >= last.end && atMs - last.end <= 30 * 60_000) {
    sessions[sessions.length - 1] = { ...last, end: atMs };
  } else {
    sessions.push({ start: atMs, end: atMs });
  }
  const partial = row.details ? row.details.partial : row.duration > 0 || row.word_count > 0;
  return { chapters, sessions, ...(partial ? { partial: true } : {}) };
}

export type Period = '週' | '月';

export function periodStart(date: string, period: Period, offset = 0): string {
  const day = new Date(date);
  if (period === '週') return addDays(date, offset * 7 - (day.getUTCDay() + 6) % 7);
  day.setUTCDate(1);
  day.setUTCMonth(day.getUTCMonth() + offset);
  return day.toISOString().slice(0, 10);
}

export function writingTrend(rows: readonly WritingLogRow[], today: string, period: Period, page = 0) {
  const size = period === '週' ? 8 : 6;
  const buckets = Array.from({ length: size }, (_, i) => {
    const start = periodStart(today, period, i + 1 - size * (page + 1));
    const end = addDays(periodStart(start, period, 1), -1);
    return { start, end, words: 0, seconds: 0, days: 0 };
  });
  for (const row of rows) {
    const bucket = buckets.find(({ start, end }) => start <= row.date && row.date <= end);
    if (!bucket) continue;
    bucket.words += row.word_count;
    bucket.seconds += row.duration;
    if (row.word_count || row.duration || row.details) bucket.days++;
  }
  return buckets;
}

export function clockTime(ms: number): string {
  const time = new Date(ms + TAIPEI_OFFSET_MS);
  return Number.isNaN(time.getTime()) ? '時間不明' : time.toISOString().slice(11, 16);
}
