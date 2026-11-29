import { describe, expect, it } from 'vitest';
import { dailyWriteContentHash, type DailyWriteWork } from '../domain/dailyWriteReceive';
import { applyDailyWriteWorks, type ApplyDeps } from './dailyWriteApply';
import {
  DAILY_WRITE_FORMAT_REVISION,
  DAILY_WRITE_META_TABLE,
  DAILY_WRITE_WORKS_TABLE,
  DailyWriteDataError,
  assertDailyWriteDataWritable,
  readDailyWriteData,
  writeDailyWriteData,
  type DailyWriteWorkRecord,
} from './dailyWriteMeta';
import { readBookBytes, writeBookBytes } from './library';
import { CURRENT_SCHEMA_VERSION, currentSchemaVersion } from './migrations';
import { openNodeSql } from './nodeSql';
import { readFileProject, writeFileProject } from './projectFile';
import { createVersion14Shell } from './schemaFixture';
import { tableNames, type Sql } from './sql';
import { openMemoryDb } from './wasmDb';

function shell(): Sql {
  const { sql } = openNodeSql();
  createVersion14Shell(sql);
  sql.run(
    'INSERT INTO project_info (title, target_word_count, daily_target_word_count, categories_meta) VALUES (?, ?, ?, ?)',
    ['【範例】稿子', 1000, 300, '{}'],
  );
  sql.run(
    'INSERT INTO chapters (id, parent_id, name, node_type, content, mark, sort_order, is_expanded) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ['ch-1', null, '第一章　海港', 'file', '【範例】原文內容', 'Draft', 0, 1],
  );
  return sql;
}

function record(id: string, over: Partial<DailyWriteWorkRecord> = {}): DailyWriteWorkRecord {
  return {
    sourceWorkId: id,
    latestChapterId: `ch-${id}`,
    localDate: '2026-11-25',
    titleAtImport: '範例：晴天',
    payloadFingerprint: 'a'.repeat(64),
    importedAtMs: 1_764_000_000_000,
    ...over,
  };
}

describe('WO-145 第 3 段：jiufangm_daily_write_* 附加表', () => {
  it('讀沒有附加表的檔：absent，嚴格唯讀不建表', () => {
    const sql = shell();
    expect(readDailyWriteData(sql)).toEqual({ kind: 'absent' });
    expect(readFileProject(sql).dailyWrite).toEqual({ kind: 'absent' });
    expect(tableNames(sql).has(DAILY_WRITE_META_TABLE)).toBe(false);
    expect(tableNames(sql).has(DAILY_WRITE_WORKS_TABLE)).toBe(false);
  });

  it('writeFileProject 沒傳 dailyWrite：零寫入、不建表', () => {
    const sql = shell();
    const loaded = readFileProject(sql);
    writeFileProject(sql, loaded.info, loaded.tree, loaded.cards, loaded.logs);
    expect(tableNames(sql).has(DAILY_WRITE_META_TABLE)).toBe(false);
    expect(tableNames(sql).has(DAILY_WRITE_WORKS_TABLE)).toBe(false);
  });

  it('同一筆交易懶建立並寫入；schema 仍是 14；讀回一致', () => {
    const sql = shell();
    const loaded = readFileProject(sql);
    writeFileProject(sql, loaded.info, loaded.tree, loaded.cards, loaded.logs, undefined, undefined, undefined, undefined, undefined, {
      records: [record('a'), record('b')],
    });
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
    expect(currentSchemaVersion(sql)).toBe(14);
    const read = readDailyWriteData(sql);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.revision).toBe(DAILY_WRITE_FORMAT_REVISION);
      expect(read.records.map((r) => r.sourceWorkId).sort()).toEqual(['a', 'b']);
    }
    expect(sql.select(`SELECT format_revision, source_kind FROM ${DAILY_WRITE_META_TABLE}`)).toEqual([
      { format_revision: 1, source_kind: 'daily-write' },
    ]);
  });

  it('沒有紀錄也能立標記；再寫同樣內容是 skipped；更新只動有變的列', () => {
    const sql = shell();
    expect(writeDailyWriteData(sql, { records: [] })).toBe('written');
    expect(readDailyWriteData(sql).kind).toBe('ok');
    expect(writeDailyWriteData(sql, { records: [] })).toBe('skipped');
    expect(writeDailyWriteData(sql, { records: [record('a')] })).toBe('written');
    expect(writeDailyWriteData(sql, { records: [record('a')] })).toBe('skipped');
    expect(writeDailyWriteData(sql, { records: [record('a', { latestChapterId: 'ch-new' })] })).toBe('written');
    const read = readDailyWriteData(sql);
    expect(read.kind === 'ok' && read.records[0]!.latestChapterId).toBe('ch-new');
  });

  it('格式不對丟 DailyWriteDataError；不傳入完全不動', () => {
    const sql = shell();
    expect(writeDailyWriteData(sql, null)).toBe('skipped');
    expect(writeDailyWriteData(sql, undefined)).toBe('skipped');
    expect(() => writeDailyWriteData(sql, { records: [record('a'), record('a')] })).toThrow(DailyWriteDataError);
    expect(() => writeDailyWriteData(sql, { records: [record('a', { payloadFingerprint: '' })] })).toThrow(
      DailyWriteDataError,
    );
    expect(tableNames(sql).has(DAILY_WRITE_META_TABLE)).toBe(false);
  });

  it('較新 format_revision：唯讀保留、不擋正文、不覆寫', () => {
    const sql = shell();
    writeDailyWriteData(sql, { records: [record('a')] });
    sql.run(`UPDATE ${DAILY_WRITE_META_TABLE} SET format_revision = 2 WHERE id = 1`);
    const loaded = readFileProject(sql);
    expect(loaded.dailyWrite).toEqual({ kind: 'newer-revision', revision: 2 });
    expect(() => assertDailyWriteDataWritable(sql)).not.toThrow();
    loaded.tree[0]!.content = '【範例】新的字';
    writeFileProject(sql, loaded.info, loaded.tree, loaded.cards, loaded.logs, undefined, undefined, undefined, undefined, undefined, {
      records: [record('zzz')],
    });
    expect(readFileProject(sql).tree[0]?.content).toBe('【範例】新的字');
    expect(sql.select(`SELECT source_work_id FROM ${DAILY_WRITE_WORKS_TABLE}`)).toEqual([{ source_work_id: 'a' }]);
  });

  it('損壞：讀成 corrupt、檢查會擋存檔、寫入絕不當空白覆寫', () => {
    const sql = shell();
    writeDailyWriteData(sql, { records: [record('a')] });
    sql.exec(`DROP TABLE ${DAILY_WRITE_WORKS_TABLE}`);
    expect(readDailyWriteData(sql).kind).toBe('corrupt');
    expect(readFileProject(sql).tree).toHaveLength(1);
    expect(() => assertDailyWriteDataWritable(sql)).toThrow(DailyWriteDataError);
    expect(writeDailyWriteData(sql, { records: [record('b')] })).toBe('corrupt');
    expect(tableNames(sql).has(DAILY_WRITE_WORKS_TABLE)).toBe(false);
  });

  it('保留未知欄位', () => {
    const sql = shell();
    writeDailyWriteData(sql, { records: [record('a')] });
    sql.exec(`ALTER TABLE ${DAILY_WRITE_WORKS_TABLE} ADD COLUMN future_tag TEXT DEFAULT NULL`);
    sql.run(`UPDATE ${DAILY_WRITE_WORKS_TABLE} SET future_tag = 'x'`);
    writeDailyWriteData(sql, { records: [record('a', { latestChapterId: 'ch-2' })] });
    expect(sql.select(`SELECT future_tag, latest_chapter_id FROM ${DAILY_WRITE_WORKS_TABLE}`)).toEqual([
      { future_tag: 'x', latest_chapter_id: 'ch-2' },
    ]);
  });
});

/* ───── 尋書與追加（用記憶體稿庫，不碰真實空間） ───── */

function work(id: string, over: Partial<DailyWriteWork> = {}): DailyWriteWork {
  return { sourceWorkId: id, localDate: '2026-11-25', title: '範例：晴天', body: '今天去散步。', ...over };
}

function fakeLibrary(startMs = 1_800_000_000_000) {
  const files = new Map<string, Uint8Array>();
  let clock = startMs;
  const deps: ApplyDeps = {
    loadBooks: async () => {
      const books: Awaited<ReturnType<typeof readBookBytes>>[] = [];
      for (const [key, bytes] of files) books.push(await readBookBytes(`${key}.db`, bytes, key));
      return books;
    },
    saveBook: async (key, _filename, _title, info, tree, cards, logs, _mark, _persist, ie, ee, bm, tr, cv, dw) => {
      const bytes = await writeBookBytes(files.get(key), info, tree, cards, logs, ie, ee, bm, tr, cv, dw);
      files.set(key, bytes);
      return bytes;
    },
    nowMs: () => (clock += 1000),
    bookGoal: () => 100000,
  };
  return { files, deps };
}

async function readBook(files: Map<string, Uint8Array>, key: string) {
  return readBookBytes(`${key}.db`, files.get(key)!, key);
}

describe('WO-145 第 3 段：尋書與追加寫入', () => {
  it('新建標記稿：書名「來自日日寫」、每篇一章不分章、不記住章、schema 仍 14', async () => {
    const lib = fakeLibrary();
    const outcome = await applyDailyWriteWorks(
      [
        work('a', { localDate: '2026-11-24', title: null, body: '第一行\n第二行' }),
        work('b', { title: '第三章　霧港', body: '第一章\n不分章' }),
      ],
      lib.deps,
    );
    expect(outcome.kind).toBe('applied');
    if (outcome.kind !== 'applied') return;
    expect(outcome).toMatchObject({ added: 2, skippedUnchanged: 0, createdBook: true });
    const book = await readBook(lib.files, outcome.projectId!);
    expect(book.title).toBe('來自日日寫');
    expect(book.tree.map((n) => n.title)).toEqual(['2026-11-24', '2026-11-25　第三章　霧港']);
    expect(book.tree.map((n) => n.content)).toEqual(['第一行\n第二行', '第一章\n不分章']);
    expect(book.tree.every((n) => n.type === 'file' && n.progress === 'Draft')).toBe(true);
    expect(book.info.lastOpenedNodeId).toBeNull();
    expect(book.dailyWrite?.kind).toBe('ok');
    expect(book.bookMeta?.kind).toBe('ok');
    const db = await openMemoryDb(lib.files.get(outcome.projectId!)!);
    try {
      expect(currentSchemaVersion(db.sql)).toBe(14);
    } finally {
      db.close();
    }
  });

  it('改書名後再傳仍進同一本，不另建；新章追加在最末、舊章不動', async () => {
    const lib = fakeLibrary();
    const first = await applyDailyWriteWorks([work('a')], lib.deps);
    if (first.kind !== 'applied') throw new Error('x');
    const key = first.projectId!;
    // 作家改書名並改了舊章的字
    let book = await readBook(lib.files, key);
    book.tree[0]!.content = '【範例】我自己改過的字';
    book.info.title = '我的短篇集';
    lib.files.set(key, await writeBookBytes(lib.files.get(key), book.info, book.tree, book.cards, book.logs));

    const second = await applyDailyWriteWorks([work('b', { localDate: '2026-11-20', title: null, body: '更早的一篇' })], lib.deps);
    if (second.kind !== 'applied') throw new Error('x');
    expect(second.projectId).toBe(key);
    expect(second.createdBook).toBe(false);
    expect(lib.files.size).toBe(1);
    book = await readBook(lib.files, key);
    expect(book.title).toBe('我的短篇集');
    expect(book.tree.map((n) => n.title)).toEqual(['2026-11-25　範例：晴天', '2026-11-20']);
    expect(book.tree[0]!.content).toBe('【範例】我自己改過的字');
  });

  it('同名但沒有標記的稿不併入，另建「來自日日寫 2」', async () => {
    const lib = fakeLibrary();
    const plain = shell();
    const loaded = readFileProject(plain);
    loaded.info.title = '來自日日寫';
    lib.files.set('p-1', await writeBookBytes(null, loaded.info, loaded.tree, loaded.cards, loaded.logs));
    const outcome = await applyDailyWriteWorks([work('a')], lib.deps);
    if (outcome.kind !== 'applied') throw new Error('x');
    expect(outcome.projectId).not.toBe('p-1');
    expect((await readBook(lib.files, outcome.projectId!)).title).toBe('來自日日寫 2');
    const stillPlain = await readBook(lib.files, 'p-1');
    expect(stillPlain.tree).toHaveLength(1);
    expect(stillPlain.dailyWrite).toEqual({ kind: 'absent' });
    // 再傳一次：進有標記的那一本，不是第三本
    const again = await applyDailyWriteWorks([work('c', { body: '另一篇' })], lib.deps);
    if (again.kind !== 'applied') throw new Error('x');
    expect(again.projectId).toBe(outcome.projectId);
    expect(lib.files.size).toBe(2);
  });

  it('多本都有標記：採最早建立的，不另建第三本', async () => {
    const lib = fakeLibrary();
    const a = await applyDailyWriteWorks([work('a')], lib.deps);
    if (a.kind !== 'applied') throw new Error('x');
    const second = await readBook(lib.files, a.projectId!);
    const bytes2 = await writeBookBytes(
      null,
      { ...second.info, title: '另一本' },
      second.tree,
      [],
      [],
      undefined,
      undefined,
      { bookUuid: '11111111-2222-4333-8444-555555555555', createdAtMs: 9_999_999_999_999 },
      undefined,
      undefined,
      { records: [] },
    );
    lib.files.set('p-late', bytes2);
    const outcome = await applyDailyWriteWorks([work('z', { body: '新的一篇' })], lib.deps);
    if (outcome.kind !== 'applied') throw new Error('x');
    expect(outcome.projectId).toBe(a.projectId);
    expect(lib.files.size).toBe(2);
  });

  it('未改跳過、有改另存新章加（再次傳送）、舊章不動', async () => {
    const lib = fakeLibrary();
    const first = await applyDailyWriteWorks([work('a')], lib.deps);
    if (first.kind !== 'applied') throw new Error('x');
    const key = first.projectId!;

    const before = lib.files.get(key)!;
    const same = await applyDailyWriteWorks([work('a')], lib.deps);
    expect(same).toMatchObject({ kind: 'applied', added: 0, skippedUnchanged: 1, projectId: key });
    expect(lib.files.get(key)).toBe(before); // 零新章完全不寫檔
    expect((await readBook(lib.files, key)).tree).toHaveLength(1);

    const changed = await applyDailyWriteWorks([work('a', { body: '今天去散步，又下雨。' })], lib.deps);
    expect(changed).toMatchObject({ added: 1, skippedUnchanged: 0 });
    let book = await readBook(lib.files, key);
    expect(book.tree.map((n) => n.title)).toEqual([
      '2026-11-25　範例：晴天',
      '2026-11-25　範例：晴天（再次傳送）',
    ]);
    expect(book.tree[0]!.content).toBe('今天去散步。');
    const records = book.dailyWrite?.kind === 'ok' ? book.dailyWrite.records : [];
    expect(records).toHaveLength(1);
    expect(records[0]!.latestChapterId).toBe(book.tree[1]!.id);
    expect(records[0]!.payloadFingerprint).toBe(
      dailyWriteContentHash(work('a', { body: '今天去散步，又下雨。' })),
    );

    await applyDailyWriteWorks([work('a', { body: '第三個版本' })], lib.deps);
    book = await readBook(lib.files, key);
    expect(book.tree[2]!.title).toBe('2026-11-25　範例：晴天（再次傳送 2）');
  });

  it('空篇不建章、不留 source 紀錄；補寫正文再傳不會被誤判已傳過；只有英文要建章', async () => {
    const lib = fakeLibrary();
    const empty = await applyDailyWriteWorks([work('e', { body: ' 　\n ' })], lib.deps);
    expect(empty).toMatchObject({ kind: 'applied', projectId: null, added: 0, skippedUnchanged: 0 });
    expect(lib.files.size).toBe(0);

    const mixed = await applyDailyWriteWorks(
      [work('e', { body: '  ' }), work('en', { title: null, body: 'Hello world' })],
      lib.deps,
    );
    if (mixed.kind !== 'applied') throw new Error('x');
    expect(mixed.added).toBe(1);
    const book = await readBook(lib.files, mixed.projectId!);
    const ids = book.dailyWrite?.kind === 'ok' ? book.dailyWrite.records.map((r) => r.sourceWorkId) : [];
    expect(ids).toEqual(['en']);

    const filled = await applyDailyWriteWorks([work('e', { body: '補寫了正文' })], lib.deps);
    expect(filled).toMatchObject({ added: 1, skippedUnchanged: 0 });
    expect((await readBook(lib.files, mixed.projectId!)).tree.at(-1)!.title).toBe('2026-11-25　範例：晴天');
  });

  it('寫入失敗回 failed；空間不夠回 no-space；不留半套稿', async () => {
    const lib = fakeLibrary();
    const full: ApplyDeps = {
      ...lib.deps,
      saveBook: async () => {
        throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      },
    };
    expect(await applyDailyWriteWorks([work('a')], full)).toEqual({ kind: 'failed', reason: 'no-space' });
    const broken: ApplyDeps = {
      ...lib.deps,
      saveBook: async () => {
        throw new Error('boom');
      },
    };
    expect(await applyDailyWriteWorks([work('a')], broken)).toEqual({ kind: 'failed', reason: 'write-failed' });
    expect(lib.files.size).toBe(0);
  });

  it('封存篇照收；排序由舊到新', async () => {
    const lib = fakeLibrary();
    const outcome = await applyDailyWriteWorks(
      [
        work('late', { localDate: '2026-11-26', isArchived: true, title: null }),
        work('early', { localDate: '2026-11-01', title: null, body: '早的' }),
      ],
      lib.deps,
    );
    if (outcome.kind !== 'applied') throw new Error('x');
    expect((await readBook(lib.files, outcome.projectId!)).tree.map((n) => n.title)).toEqual([
      '2026-11-01',
      '2026-11-26',
    ]);
  });
});
