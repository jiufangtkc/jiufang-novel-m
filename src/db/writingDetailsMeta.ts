import type { WritingDetails } from '../domain/writingHistory';
import { inspectExtensionMetaTable, isNonNegativeSafeInteger, JIUFANGM_TABLE_PREFIX } from './extensionMeta';
import type { Sql } from './sql';

const table = `${JIUFANGM_TABLE_PREFIX}writing_details_meta`;

function validDay(day: WritingDetails): boolean {
  return Boolean(day && Array.isArray(day.chapters) && Array.isArray(day.sessions)
    && day.chapters.every((item) => item && typeof item.id === 'string'
      && typeof item.title === 'string' && Number.isSafeInteger(item.words))
    && day.sessions.every((item) => item && isNonNegativeSafeInteger(item.start)
      && isNonNegativeSafeInteger(item.end) && item.start <= item.end && item.end < 8.64e15));
}

function readDetails(sql: Sql) {
  const meta = inspectExtensionMetaTable(sql, {
    metaTable: table,
    requiredMetaColumns: ['id', 'format_revision', 'days_json'],
    supportedRevision: 1,
    label: '寫作明細',
  });
  if (meta.kind !== 'ok') return meta;
  try {
    const raw = sql.select(`SELECT days_json FROM ${table} WHERE id = 1`)[0]?.days_json;
    const days: Record<string, WritingDetails> = JSON.parse(String(raw));
    if (days && typeof days === 'object' && !Array.isArray(days)
      && Object.entries(days).every(([key, day]) => /^\d{4}-\d{2}-\d{2}$/.test(key) && validDay(day))) {
      return { ...meta, days };
    }
  } catch {
    // 附加資料損壞時仍能開啟正文及原有每日總計。
  }
  return { kind: 'corrupt' } as const;
}

export function writingDetailsByDay(sql: Sql): Record<string, WritingDetails> {
  const data = readDetails(sql);
  return Object.assign(Object.create(null), data.kind === 'ok' ? data.days : {});
}

/** 只在有明細的寫作日更新附加資料。保留其他日期與未知欄位。 */
export function writeWritingDetails(sql: Sql, logs: readonly { date: string; details?: WritingDetails }[]) {
  const updates = logs.filter((log) => log.details);
  if (!updates.length) return;
  const data = readDetails(sql);
  // 無法安全更新明細時保留原表，讓正文繼續存檔。
  if (data.kind === 'newer-revision' || data.kind === 'corrupt') return;
  const days = data.kind === 'ok' ? { ...data.days } : {};
  for (const { date, details } of updates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !details || !validDay(details)) return;
    days[date] = details;
  }
  const json = JSON.stringify(days);
  if (data.kind === 'absent') {
    sql.exec(`CREATE TABLE ${table} (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      format_revision INTEGER NOT NULL,
      days_json TEXT NOT NULL
    )`);
    sql.run(`INSERT INTO ${table} (id, format_revision, days_json) VALUES (1, 1, ?)`, [json]);
  } else if (JSON.stringify(data.days) !== json) {
    sql.run(`UPDATE ${table} SET days_json = ? WHERE id = 1`, [json]);
  } else return;
  if (JSON.stringify(writingDetailsByDay(sql)) !== json) throw new Error('寫作明細存檔核對失敗。');
}
