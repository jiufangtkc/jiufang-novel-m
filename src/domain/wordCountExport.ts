import type { GoalSchedule } from './dailyGoal';

/** 一本稿子的每日實寫字數（只有日期與字數，不帶任何書名或內文）。 */
export interface DailyWords {
  dayKey: string;
  wordCount: number;
}

/** 把一本稿子的結算狀態攤成每日字數（已結算的日子加上進行中的那天）。 */
export function scheduleDailyWords(schedule: GoalSchedule): DailyWords[] {
  return [...schedule.settled, ...(schedule.open ? [schedule.open] : [])].map((day) => ({
    dayKey: day.dayKey,
    wordCount: day.wordCount,
  }));
}

/**
 * WO-180：匯出寫作字數給日日寫（字數交換規格 v1 通道 B 小檔案）。
 *
 * 隱私白名單：只有日期與字數；絕不放書名、章名、專案名、內文、路徑或裝置名稱。
 * 字數口徑：這個裝置「當日實寫總字數」＝本機所有非「來自日日寫」稿子的每日實寫字數加總
 *（規格第 2、6 節）。「來自日日寫」那本由呼叫端排除，不會傳進來；
 * 日日寫傳來的章與文字檔匯入不經打字流程，本來就不在實寫字數裡。
 */

export const WORD_COUNT_SCHEMA_VERSION = 1;
export const WORD_COUNT_KIND = 'jiufang-daily-word-counts';
export const WORD_COUNT_SOURCE = 'jiufang-novel-m';
export const WORD_COUNT_MAX_ENTRIES = 3660;
export const WORD_COUNT_MAX_WORDS = 1_000_000;
export const WORD_COUNT_FILE_LIMIT_BYTES = 512 * 1024;
export const WORD_COUNT_MIME = 'application/json;charset=utf-8';

export interface WordCountEntry {
  date: string;
  words: number;
  sourceId: string;
}

export interface WordCountExport {
  schemaVersion: 1;
  kind: typeof WORD_COUNT_KIND;
  source: typeof WORD_COUNT_SOURCE;
  sourceVersion?: string;
  dayRolloverHour: number;
  exportedAt: string;
  entries: WordCountEntry[];
}

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

function taipeiIso(instant: Date): string {
  return `${new Date(instant.getTime() + TAIPEI_OFFSET_MS).toISOString().slice(0, 19)}+08:00`;
}

/** 檔名：jiufang-words-YYYY-MM-DD.json（日期取臺北時間當天）。 */
export function wordCountFilename(instant: Date): string {
  return `jiufang-words-${taipeiIso(instant).slice(0, 10)}.json`;
}

/**
 * 組出 v1 小檔案內容。沒有任何大於 0 的日子時回 null（規格要求 entries 至少 1 筆，不產空檔）。
 * 同一天只留一筆；字數取整數並限制在 0..1,000,000；超過 3,660 筆只留最近的。
 */
export function buildWordCountExport(input: {
  /** 每一本要計入的稿子各給一份每日字數；同一天跨稿子會加總。 */
  books: ReadonlyArray<ReadonlyArray<DailyWords>>;
  dayRolloverHour: number;
  sourceId: string;
  exportedAt: Date;
  sourceVersion?: string;
}): WordCountExport | null {
  const byDate = new Map<string, number>();
  for (const book of input.books) {
    // 同一本稿子同一天只算一筆（後面的覆蓋前面的）；不同稿子才相加。
    const own = new Map<string, number>();
    for (const day of book) {
      const words = Math.max(0, Math.floor(day.wordCount));
      if (!Number.isFinite(words)) continue;
      own.set(day.dayKey, words);
    }
    for (const [dayKey, words] of own) byDate.set(dayKey, (byDate.get(dayKey) ?? 0) + words);
  }
  for (const [dayKey, words] of byDate) {
    const clamped = Math.min(WORD_COUNT_MAX_WORDS, words);
    if (clamped <= 0) byDate.delete(dayKey);
    else byDate.set(dayKey, clamped);
  }
  const entries = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-WORD_COUNT_MAX_ENTRIES)
    .map(([date, words]) => ({ date, words, sourceId: input.sourceId }));
  if (entries.length === 0) return null;
  return {
    schemaVersion: WORD_COUNT_SCHEMA_VERSION,
    kind: WORD_COUNT_KIND,
    source: WORD_COUNT_SOURCE,
    ...(input.sourceVersion ? { sourceVersion: input.sourceVersion } : {}),
    dayRolloverHour: input.dayRolloverHour,
    exportedAt: taipeiIso(input.exportedAt),
    entries,
  };
}

export function serializeWordCountExport(data: WordCountExport): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(data, null, 2)}\n`);
}
