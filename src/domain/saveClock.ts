import { formatCalendarDateFromDate } from './formatCalendarDate';

/** 顯示存檔時間（臺灣習慣，24 小時制）。 */
export function formatClockTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatLastExportLabel(timestampMs: number | null, now = new Date()): string {
  if (timestampMs == null) return '還沒另存過';
  const when = new Date(timestampMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfWhen = new Date(when.getFullYear(), when.getMonth(), when.getDate());
  if (startOfWhen.getTime() === startOfToday.getTime()) {
    return `今天 ${formatClockTime(when)}`;
  }
  return `${formatCalendarDateFromDate(when, now)} ${formatClockTime(when)}`;
}

export function formatLastProjectSave(timestampMs: number | null, now = new Date()): string {
  if (timestampMs == null) return '還沒儲存過';
  const when = new Date(timestampMs);
  const sameDay =
    when.getFullYear() === now.getFullYear() &&
    when.getMonth() === now.getMonth() &&
    when.getDate() === now.getDate();
  if (sameDay) return formatClockTime(when);
  return `${formatCalendarDateFromDate(when, now)} ${formatClockTime(when)}`;
}

/**
 * WO-152：開檔時讀到的檔案修改時間（File.lastModified）是否可用。
 * 必須是有限的 number 且嚴格大於 0；0、NaN、負數、非數字都視為讀不到。
 * 不因為「很接近現在」就丟棄。可用時回傳該值，否則回傳 null。
 */
export function usableFileTimeMs(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function latestSaveTimestamp(meta: {
  lastAutoSaveMs: number | null;
  lastManualSaveMs: number | null;
}): number | null {
  const values = [meta.lastAutoSaveMs, meta.lastManualSaveMs].filter(
    (value): value is number => value != null,
  );
  if (values.length === 0) return null;
  return Math.max(...values);
}

/** 上次編輯時間：自動暫存、立刻暫存、存回檔案。另存時間另外顯示。 */
export function latestEditTimestamp(
  meta:
    | {
        lastAutoSaveMs: number | null;
        lastManualSaveMs: number | null;
        lastProjectSaveMs?: number | null;
      }
    | null
    | undefined,
): number | null {
  if (!meta) return null;
  const values = [meta.lastAutoSaveMs, meta.lastManualSaveMs, meta.lastProjectSaveMs ?? null].filter(
    (value): value is number => value != null,
  );
  if (values.length === 0) return null;
  return Math.max(...values);
}
