import {
  inspectExtensionMetaTable,
  isNonNegativeSafeInteger,
  selectKnownColumns,
  updateKnownColumns,
  type ExtensionReadState,
} from './extensionMeta';
import { type Sql } from './sql';

/**
 * WO-145：「來自日日寫」的來源標記與已收篇章對應，寫進稿子的獨立附加表，跟著稿子走。
 * 對齊 jiufangm_* 統一四態（absent / ok / newer-revision / corrupt）：
 * - 不升 schema_version（CURRENT_SCHEMA_VERSION 維持 14），format_revision 從 1 起。
 * - 不宣告任何指向 chapters(id) 的 SQLite 外鍵。
 * - 讀檔只讀、不建表；建立與寫入只在存檔交易（writeFileProject）裡做，懶建立：
 *   沒有傳入日日寫資料、也不是這本標記稿時完全零寫入。
 * - 這張表不是稿子身分證（jiufangm_book_meta）；書名改了、身分證怎麼變，來源標記都不受影響。
 *
 * jiufangm_daily_write_meta：單列（id = 1）
 *   format_revision  附加格式修訂值（目前 1）
 *   source_kind      穩定來源標記，固定 'daily-write'；有這張表且狀態 ok 就認定是「來自日日寫」那一本
 * jiufangm_daily_write_works：每個已收下的 sourceWorkId 一列（只留最新一次）
 *   source_work_id       日日寫的 Work.id（唯一主鍵）
 *   latest_chapter_id    最新一次收下時建的章（舊章 id 不另記，舊章也不改）
 *   local_date           寫作日 YYYY-MM-DD
 *   title_at_import      收下時的標題（無標題為空字串）
 *   payload_fingerprint  內容雜湊（標題 + LF + 正文，不含 localDate；見 dailyWriteReceive）
 *   imported_at_ms       收下時間（毫秒）
 */
export const DAILY_WRITE_META_TABLE = 'jiufangm_daily_write_meta';
export const DAILY_WRITE_WORKS_TABLE = 'jiufangm_daily_write_works';
export const DAILY_WRITE_TABLES = [DAILY_WRITE_META_TABLE, DAILY_WRITE_WORKS_TABLE] as const;
export const DAILY_WRITE_FORMAT_REVISION = 1;
export const DAILY_WRITE_SOURCE_KIND = 'daily-write';

const META_COLUMNS = ['id', 'format_revision', 'source_kind'] as const;
const WORK_COLUMNS = [
  'source_work_id',
  'latest_chapter_id',
  'local_date',
  'title_at_import',
  'payload_fingerprint',
  'imported_at_ms',
] as const;

export interface DailyWriteWorkRecord {
  sourceWorkId: string;
  latestChapterId: string;
  localDate: string;
  titleAtImport: string;
  payloadFingerprint: string;
  importedAtMs: number;
}

export type DailyWriteRead = ExtensionReadState<{
  records: DailyWriteWorkRecord[];
}>;

export interface DailyWriteWritable {
  /** 這本稿子目前應有的全部紀錄（每個 sourceWorkId 一筆）。 */
  records: readonly DailyWriteWorkRecord[];
}

export type DailyWriteWriteResult = 'written' | 'skipped' | 'newer-revision' | 'corrupt';

/** 日日寫附加資料有破壞疑慮時丟出；存檔交易會整筆回復。 */
export class DailyWriteDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DailyWriteDataError';
  }
}

/** 讀出這份檔的來源標記與已收篇章。嚴格唯讀，不建表、不改寫。 */
export function readDailyWriteData(sql: Sql): DailyWriteRead {
  const inspection = inspectExtensionMetaTable(sql, {
    metaTable: DAILY_WRITE_META_TABLE,
    requiredMetaColumns: META_COLUMNS,
    companionTables: [
      { table: DAILY_WRITE_WORKS_TABLE, requiredColumns: WORK_COLUMNS, label: '日日寫篇章' },
    ],
    supportedRevision: DAILY_WRITE_FORMAT_REVISION,
    label: '日日寫來源',
  });
  if (inspection.kind !== 'ok') return inspection;

  const metaRows = selectKnownColumns(sql, DAILY_WRITE_META_TABLE, ['source_kind'], 'id = ?', [1]);
  if (metaRows.length !== 1 || metaRows[0]!.source_kind !== DAILY_WRITE_SOURCE_KIND) {
    return { kind: 'corrupt', reason: '日日寫來源標記損壞' };
  }

  const records: DailyWriteWorkRecord[] = [];
  const seen = new Set<string>();
  for (const row of selectKnownColumns(sql, DAILY_WRITE_WORKS_TABLE, WORK_COLUMNS)) {
    const {
      source_work_id: id,
      latest_chapter_id: chapterId,
      local_date: localDate,
      title_at_import: title,
      payload_fingerprint: fingerprint,
      imported_at_ms: importedAtMs,
    } = row;
    if (typeof id !== 'string' || id === '') return { kind: 'corrupt', reason: '日日寫篇章代號損壞' };
    if (seen.has(id)) return { kind: 'corrupt', reason: '日日寫篇章代號重複' };
    seen.add(id);
    if (typeof chapterId !== 'string') return { kind: 'corrupt', reason: '日日寫章代號損壞' };
    if (typeof localDate !== 'string') return { kind: 'corrupt', reason: '日日寫日期損壞' };
    if (typeof title !== 'string') return { kind: 'corrupt', reason: '日日寫標題損壞' };
    if (typeof fingerprint !== 'string' || fingerprint === '') {
      return { kind: 'corrupt', reason: '日日寫內容雜湊損壞' };
    }
    if (!isNonNegativeSafeInteger(importedAtMs)) {
      return { kind: 'corrupt', reason: '日日寫收下時間損壞' };
    }
    records.push({
      sourceWorkId: id,
      latestChapterId: chapterId,
      localDate,
      titleAtImport: title,
      payloadFingerprint: fingerprint,
      importedAtMs,
    });
  }
  return { kind: 'ok', revision: inspection.revision, records };
}

/** 這份讀取結果是否代表「來自日日寫」那一本（只看標記，不看書名）。 */
export function isDailyWriteMarked(read: DailyWriteRead | undefined): boolean {
  return read?.kind === 'ok';
}

function sameRecord(a: DailyWriteWorkRecord, b: DailyWriteWorkRecord): boolean {
  return (
    a.latestChapterId === b.latestChapterId &&
    a.localDate === b.localDate &&
    a.titleAtImport === b.titleAtImport &&
    a.payloadFingerprint === b.payloadFingerprint &&
    a.importedAtMs === b.importedAtMs
  );
}

/**
 * 把來源標記與已收篇章寫進附加表（必須在呼叫端的交易內執行）。
 *
 * - 未傳入（null／undefined）時完全不建表、不寫 DML（維持 P0-4 零寫入）。
 * - 較新修訂值（newer-revision）或已損壞（corrupt）：原表完全不動，回傳對應狀態。
 * - 懶建立：第一次傳入時建兩張表並寫標記（即使紀錄是空的，標記也要有）。
 * - 差異同步：只對有變動的列發 INSERT／UPDATE／DELETE；更新只寫本版已知欄位。
 * - 寫完於交易內讀回核對，不符即丟 DailyWriteDataError 觸發 ROLLBACK。
 */
export function writeDailyWriteData(
  sql: Sql,
  input?: DailyWriteWritable | null,
): DailyWriteWriteResult {
  if (input == null) return 'skipped';

  const wanted = new Map<string, DailyWriteWorkRecord>();
  for (const record of input.records) {
    if (typeof record.sourceWorkId !== 'string' || record.sourceWorkId === '') {
      throw new DailyWriteDataError('要寫入的日日寫篇章代號格式不對');
    }
    if (wanted.has(record.sourceWorkId)) {
      throw new DailyWriteDataError('要寫入的日日寫篇章代號重複');
    }
    if (
      typeof record.latestChapterId !== 'string' ||
      typeof record.localDate !== 'string' ||
      typeof record.titleAtImport !== 'string' ||
      typeof record.payloadFingerprint !== 'string' ||
      record.payloadFingerprint === '' ||
      !isNonNegativeSafeInteger(record.importedAtMs)
    ) {
      throw new DailyWriteDataError('要寫入的日日寫篇章格式不對');
    }
    wanted.set(record.sourceWorkId, { ...record });
  }

  const current = readDailyWriteData(sql);
  if (current.kind === 'newer-revision' || current.kind === 'corrupt') return current.kind;

  if (current.kind === 'absent') {
    sql.exec(`CREATE TABLE IF NOT EXISTS ${DAILY_WRITE_META_TABLE} (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      format_revision INTEGER NOT NULL,
      source_kind TEXT NOT NULL
    )`);
    sql.exec(`CREATE TABLE IF NOT EXISTS ${DAILY_WRITE_WORKS_TABLE} (
      source_work_id TEXT PRIMARY KEY NOT NULL,
      latest_chapter_id TEXT NOT NULL,
      local_date TEXT NOT NULL,
      title_at_import TEXT NOT NULL DEFAULT '',
      payload_fingerprint TEXT NOT NULL,
      imported_at_ms INTEGER NOT NULL
    )`);
    sql.run(
      `INSERT OR IGNORE INTO ${DAILY_WRITE_META_TABLE} (id, format_revision, source_kind) VALUES (1, ?, ?)`,
      [DAILY_WRITE_FORMAT_REVISION, DAILY_WRITE_SOURCE_KIND],
    );
  }

  const existing = new Map<string, DailyWriteWorkRecord>();
  if (current.kind === 'ok') for (const record of current.records) existing.set(record.sourceWorkId, record);

  let mutated = current.kind === 'absent';
  for (const id of existing.keys()) {
    if (!wanted.has(id)) {
      sql.run(`DELETE FROM ${DAILY_WRITE_WORKS_TABLE} WHERE source_work_id = ?`, [id]);
      mutated = true;
    }
  }
  for (const [id, record] of wanted) {
    const found = existing.get(id);
    if (found) {
      if (sameRecord(found, record)) continue;
      updateKnownColumns(
        sql,
        DAILY_WRITE_WORKS_TABLE,
        [
          ['latest_chapter_id', record.latestChapterId],
          ['local_date', record.localDate],
          ['title_at_import', record.titleAtImport],
          ['payload_fingerprint', record.payloadFingerprint],
          ['imported_at_ms', record.importedAtMs],
        ],
        'source_work_id = ?',
        [id],
      );
      mutated = true;
      continue;
    }
    sql.run(
      `INSERT INTO ${DAILY_WRITE_WORKS_TABLE}
        (source_work_id, latest_chapter_id, local_date, title_at_import, payload_fingerprint, imported_at_ms)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        record.sourceWorkId,
        record.latestChapterId,
        record.localDate,
        record.titleAtImport,
        record.payloadFingerprint,
        record.importedAtMs,
      ],
    );
    mutated = true;
  }

  if (!mutated) return 'skipped';

  const after = readDailyWriteData(sql);
  if (after.kind !== 'ok') throw new DailyWriteDataError('日日寫附加資料寫入後讀不回來');
  if (after.records.length !== wanted.size) throw new DailyWriteDataError('日日寫附加資料寫入後筆數不符');
  for (const back of after.records) {
    const want = wanted.get(back.sourceWorkId);
    if (!want || !sameRecord(want, back)) throw new DailyWriteDataError('日日寫附加資料寫入後核對不符');
  }
  return 'written';
}

/**
 * 外部存檔前的檢查：僅當日日寫附加資料真的損壞（corrupt）時丟出錯誤；
 * absent、ok 與較新修訂值（newer-revision）一律放行正文存檔。
 */
export function assertDailyWriteDataWritable(sql: Sql): void {
  const result = readDailyWriteData(sql);
  if (result.kind === 'corrupt') throw new DailyWriteDataError(result.reason);
}
