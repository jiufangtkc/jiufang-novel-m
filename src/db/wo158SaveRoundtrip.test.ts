import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { manuscriptBytesOn, reduce, type SampleState } from '../state/sampleStore';
import { readFileProject } from './projectFile';
import { tableNames, type Sql } from './sql';
import { generateDesktopSampleBytes } from './testing/desktopSampleDb';
import { openMemoryDb } from './wasmDb';

/**
 * WO-158 第 2 段：範例書「存檔、重開、再存」內容一致。
 * 走的是整本存檔真正用的那一段：store 狀態 → manuscriptSnapshotParts（組出要寫的資料）→ 寫出 .db，
 * 不是直接呼叫底層寫檔函式。全部用程式產生的範例檔與記憶體資料庫，不碰任何真實稿件。
 *
 * 比對時排除的欄位（時間類），只有這一項：
 * - schema_version.applied_at（資料表升級的時間）
 * 另外不比對 sqlite_sequence（SQLite 自己的流水號記錄）。
 *
 * 範例檔本來的寫作紀錄與正文都是空的；這裡用程式產生的假資料補一列寫作紀錄與一章正文，
 * 讓往返比對不是只比空表。
 *
 * 測試輸出會印出第一次存出內容的摘要（各資料表列數與整體雜湊，不寫進倉庫），
 * 派工者可以在基底版本跑同一份測試，比對「改動前後同一本範例書存出的內容」是否一致。
 */

const NOW = new Date('2026-12-05T10:00:00+08:00');
const ROUNDTRIP_BOOK = 'wo158-roundtrip';
const FIXED_UUID = 'a1b2c3d4-0000-4000-8000-000000000158';
const FIXED_CREATED_AT_MS = 1_764_000_000_000;
const CHAPTER_TEXT = '【範例】這一章有一段假正文，用來確認往返不丟字。';
const EXCLUDED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  schema_version: ['applied_at'],
};

type Dump = Record<string, Record<string, unknown>[]>;

function dumpTables(sql: Sql): Dump {
  const result: Dump = {};
  const names = [...tableNames(sql)].filter((name) => name !== 'sqlite_sequence').sort();
  for (const name of names) {
    const skip = new Set(EXCLUDED_COLUMNS[name] ?? []);
    const rows = sql.select(`SELECT * FROM ${name}`).map((row) => {
      const kept: Record<string, unknown> = {};
      for (const [column, value] of Object.entries(row)) {
        if (!skip.has(column)) kept[column] = value;
      }
      return kept;
    });
    rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    result[name] = rows;
  }
  return result;
}

async function dumpContent(bytes: Uint8Array): Promise<Dump> {
  const db = await openMemoryDb(bytes);
  try {
    return dumpTables(db.sql);
  } finally {
    db.close();
  }
}

/** 在程式產生的範例檔上補一列寫作紀錄與一章假正文。 */
async function sampleWithLogAndText(): Promise<Uint8Array> {
  const base = await generateDesktopSampleBytes();
  const db = await openMemoryDb(base);
  try {
    db.sql.run(
      `INSERT INTO writing_logs (date, duration, word_count, ai_continuation_count, ai_continuation_chars, ai_chat_count, ai_details, paste_large_count, delete_large_count)
       VALUES (?, ?, ?, 0, 0, 0, '{}', 0, 0)`,
      ['2026-12-01', 600, 1200],
    );
    db.sql.run(`UPDATE chapters SET content = ? WHERE id = ?`, [CHAPTER_TEXT, 'ch-sample-doc-1']);
    return db.exportBytes();
  } finally {
    db.close();
  }
}

/** 用開檔同一套讀法讀出 .db，再用既有的 attach-file 動作放進 store，等於「開檔」。 */
async function openIntoStore(bytes: Uint8Array, pinIdentity: boolean): Promise<SampleState> {
  const db = await openMemoryDb(bytes);
  try {
    const parsed = readFileProject(db.sql);
    const state = demoFixtureState(NOW);
    return reduce(state, {
      type: 'attach-file',
      project: {
        id: ROUNDTRIP_BOOK,
        dbKey: ROUNDTRIP_BOOK,
        title: parsed.info.title,
        updatedLabel: '剛剛',
        bookGoal: parsed.info.targetWordCount,
        nodes: parsed.tree,
        origin: 'file',
        ...(pinIdentity
          ? { bookUuid: FIXED_UUID, bookCreatedAtMs: FIXED_CREATED_AT_MS, originBookUuid: null }
          : {}),
      },
      schedule: state.schedule,
      extras: {
        info: parsed.info,
        cards: parsed.cards,
        logs: parsed.logs,
        transfer: parsed.transfer,
        timeline: parsed.timeline,
        bookMeta: parsed.bookMeta,
        trash: parsed.trash,
        chapterVersions: parsed.chapterVersions,
      },
    });
  } finally {
    db.close();
  }
}

/** 整本存檔：和 App 存檔同一段資料組裝，寫在給定的底稿上。 */
async function saveWholeBook(state: SampleState, base: Uint8Array): Promise<Uint8Array> {
  const project = state.projects.find((item) => item.id === ROUNDTRIP_BOOK);
  if (!project) throw new Error('測試用稿子沒有放進 store');
  return manuscriptBytesOn(state, project, base);
}

function textOfNodes(nodes: readonly ChapterNode[]): string[] {
  return nodes.flatMap((node) => [node.content ?? '', ...textOfNodes(node.children ?? [])]);
}

describe('WO-158 範例書整本存檔、重開、再存內容一致', () => {
  it('store → 整本存檔 → 讀回 → 再整本存檔：全部資料表內容相同（時間欄位除外），寫作紀錄與正文都還在', async () => {
    const original = await sampleWithLogAndText();

    const state1 = await openIntoStore(original, true);
    const saved1 = await saveWholeBook(state1, original);

    // 重開：讀回第一次存出的檔
    const reopenedDb = await openMemoryDb(saved1);
    try {
      const parsed = readFileProject(reopenedDb.sql);
      expect(parsed.logs.some((log) => log.date === '2026-12-01' && log.word_count === 1200)).toBe(true);
      expect(textOfNodes(parsed.tree)).toContain(CHAPTER_TEXT);
    } finally {
      reopenedDb.close();
    }

    const state2 = await openIntoStore(saved1, false);
    const saved2 = await saveWholeBook(state2, saved1);

    const dump1 = await dumpContent(saved1);
    const dump2 = await dumpContent(saved2);
    expect(dump2).toEqual(dump1);

    // 摘要：給派工者拿同一份測試在基底版本比對。只印列數與雜湊，不寫進倉庫。
    const counts = Object.fromEntries(Object.entries(dump1).map(([name, rows]) => [name, rows.length]));
    const digest = createHash('sha256').update(new TextEncoder().encode(JSON.stringify(dump1))).digest('hex');
    console.log(`[WO-158 存檔摘要] 各資料表列數 ${JSON.stringify(counts)}`);
    console.log(`[WO-158 存檔摘要] 內容雜湊 sha256=${digest}`);
  });
});
