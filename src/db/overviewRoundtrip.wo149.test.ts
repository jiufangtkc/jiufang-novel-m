import { describe, expect, it } from 'vitest';
import { CATEGORY_TIMELINE } from '../domain/cardCategories';
import { applyChapterLink } from '../state/overviewLink';
import { buildEventIndex } from '../domain/overview';
import { writeBookBytes } from './bookWrite';
import { readBookBytes } from './library';
import { CURRENT_SCHEMA_VERSION, currentSchemaVersion } from './migrations';
import type { FileCard } from './projectFile';
import { tableNames, type Sql } from './sql';
import { generateDesktopSampleBytes } from './testing/desktopSampleDb';
import {
  readTimelineData,
  TIMELINE_EVENTS_TABLE,
  TIMELINE_FORMAT_REVISION,
  TIMELINE_META_TABLE,
  TIMELINE_TABLES,
} from './timelineMeta';
import { openMemoryDb } from './wasmDb';

/**
 * WO-149 第 2 段：存檔往返。俯瞰模式連好事件與章後存檔再讀回：
 * chapter_id 仍在、schema_version 仍 14、format_revision 仍 1、沒有多出任何資料表或欄位。
 * 全部用程式產生的範例檔與記憶體資料庫，不碰任何真實稿件。
 */

async function withDb<T>(bytes: Uint8Array, run: (sql: Sql) => T | Promise<T>): Promise<T> {
  const db = await openMemoryDb(bytes);
  try {
    return await run(db.sql);
  } finally {
    db.close();
  }
}

async function mutate(bytes: Uint8Array, run: (sql: Sql) => void): Promise<Uint8Array> {
  const db = await openMemoryDb(bytes);
  try {
    run(db.sql);
    return db.exportBytes();
  } finally {
    db.close();
  }
}

async function baseWithEvents(): Promise<Uint8Array> {
  return mutate(await generateDesktopSampleBytes(), (sql) => {
    ['ev-a', 'ev-b', 'ev-c'].forEach((id, index) => {
      sql.run(
        `INSERT INTO cards (id, parent_id, category, title, content, color, is_collapsed, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, null, CATEGORY_TIMELINE, `【範例】事件 ${id}`, '', '#3C3F41', 0, index],
      );
    });
  });
}

function schemaShape(sql: Sql): { tables: string[]; columns: Record<string, string[]> } {
  const tables = [...tableNames(sql)].filter((name) => name !== 'sqlite_sequence').sort();
  const columns: Record<string, string[]> = {};
  for (const name of tables) {
    columns[name] = sql.select(`PRAGMA table_info(${name})`).map((row) => String(row.name));
  }
  return { tables, columns };
}

describe('WO-149 存檔往返（schema 與資料不丟）', () => {
  it('俯瞰連好事件與章 → 存檔 → 讀回：chapter_id 都在，schema 仍 14，format_revision 仍 1，只多出既有的兩張附加表', async () => {
    const base = await baseWithEvents();
    const baseShape = await withDb(base, schemaShape);
    const book = await readBookBytes('【範例】俯瞰往返', base, 'file-ov-roundtrip');
    expect(book.timeline).toEqual({ kind: 'absent' });

    // 用俯瞰模式同一條邏輯（planLink／applyChapterLink）連結，實際寫入走既有 updateCard 的卡片更新。
    let cards: FileCard[] = book.cards.map((card) => ({ ...card }));
    const actions = {
      updateCard: (_projectId: string, cardId: string, patch: { chapterId: string | null }) => {
        cards = cards.map((card) => (card.id === cardId ? { ...card, ...patch } : card));
      },
    };
    expect(applyChapterLink(actions, 'book', cards, book.tree, 'ev-a', 'ch-sample-doc-1').ok).toBe(true);
    expect(applyChapterLink(actions, 'book', cards, book.tree, 'ev-b', 'ch-sample-doc-2').ok).toBe(true);
    expect(applyChapterLink(actions, 'book', cards, book.tree, 'ev-b', 'ch-sample-doc-1').ok).toBe(true); // 移到這章
    // 連到卷：被拒絕
    expect(applyChapterLink(actions, 'book', cards, book.tree, 'ev-c', 'ch-sample-vol-1').ok).toBe(false);

    const saved = await writeBookBytes(base, book.info, book.tree, cards, book.logs);
    await withDb(saved, (sql) => {
      expect(CURRENT_SCHEMA_VERSION).toBe(14);
      expect(currentSchemaVersion(sql)).toBe(14);
      expect(sql.select(`SELECT * FROM ${TIMELINE_META_TABLE}`)).toEqual([
        { id: 1, format_revision: TIMELINE_FORMAT_REVISION },
      ]);
      expect(TIMELINE_FORMAT_REVISION).toBe(1);
      const read = readTimelineData(sql);
      if (read.kind !== 'ok') throw new Error(`timeline kind ${read.kind}`);
      expect(read.entries['ev-a']?.chapterId).toBe('ch-sample-doc-1');
      expect(read.entries['ev-b']?.chapterId).toBe('ch-sample-doc-1');
      expect(read.entries['ev-c']?.chapterId ?? null).toBeNull();

      const after = schemaShape(sql);
      // 多出來的表只有既有設計的兩張時間軸附加表，沒有任何新表。
      expect(after.tables.filter((name) => !baseShape.tables.includes(name))).toEqual([...TIMELINE_TABLES].sort());
      expect(after.columns[TIMELINE_EVENTS_TABLE]).toEqual(['card_id', 'story_time', 'timeline_order', 'chapter_id']);
      // 原有的表欄位一個都沒多。
      for (const name of baseShape.tables) {
        expect(after.columns[name]).toEqual(baseShape.columns[name]);
      }
    });

    // 再讀回行動版：事件仍連在章上。
    const reopened = await readBookBytes('【範例】俯瞰往返', saved, 'file-ov-roundtrip-2');
    const index = buildEventIndex(reopened.cards, reopened.tree);
    expect(index.byChapter.get('ch-sample-doc-1')?.map((event) => event.id).sort()).toEqual(['ev-a', 'ev-b']);
    expect(index.unlinked.map((event) => event.id)).toEqual(['ev-c']);
  });

  it('附加表不存在（模擬電腦版存檔丟掉）：行動版照常開檔，事件視為未連章，不壞', async () => {
    const base = await baseWithEvents();
    const book = await readBookBytes('【範例】往返', base, 'file-ov-1');
    const cards = book.cards.map((card) => (card.id === 'ev-a' ? { ...card, chapterId: 'ch-sample-doc-1' } : card));
    const saved = await writeBookBytes(base, book.info, book.tree, cards, book.logs);
    const stripped = await mutate(saved, (sql) => {
      for (const name of TIMELINE_TABLES) sql.exec(`DROP TABLE IF EXISTS ${name}`);
    });
    const reopened = await readBookBytes('【範例】往返', stripped, 'file-ov-2');
    expect(reopened.timeline).toEqual({ kind: 'absent' });
    const index = buildEventIndex(reopened.cards, reopened.tree);
    expect(index.total).toBe(3);
    expect(index.byChapter.size).toBe(0);
    expect(index.unlinked).toHaveLength(3);
  });
});
