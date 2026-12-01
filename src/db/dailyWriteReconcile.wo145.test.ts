import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { DEFAULT_PROJECT_CATEGORY_ORDER_RAW } from '../data/demoCards';
import { planDailyWriteReceive, type DailyWriteWork } from '../domain/dailyWriteReceive';
import type { DailyWriteWorkRecord } from './dailyWriteMeta';
import { applyDailyWriteWorks, type ApplyDeps } from './dailyWriteApply';
import { readBookBytes, writeBookBytes } from './library';
import type { FileProjectInfo } from './projectFile';

const INFO: FileProjectInfo = {
  title: '【範例】來自日日寫',
  logline: '',
  currentTheme: '',
  globalFontFamily: '',
  globalFontSize: 12,
  editorFontFamily: '',
  editorFontSize: 16,
  targetWordCount: 1000,
  dailyTargetWordCount: 300,
  categoryOrder: DEFAULT_PROJECT_CATEGORY_ORDER_RAW,
  expandedCategories: null,
  categoriesMeta: '{}',
  lastOpenedNodeId: null,
  lastCursorPosition: 0,
};

function node(id: string, title: string, content: string): ChapterNode {
  return { id, type: 'file', title, progress: 'Draft', content };
}

const WORK: DailyWriteWork = { sourceWorkId: 'w1', localDate: '2026-11-25', title: '範例：晴天', body: '今天去散步。' };
const FINGERPRINT = planDailyWriteReceive([WORK], new Map(), []).additions[0]!.fingerprint;

function rec(id: string, chapterId: string): DailyWriteWorkRecord {
  return {
    sourceWorkId: id,
    latestChapterId: chapterId,
    localDate: '2026-11-25',
    titleAtImport: '範例：晴天',
    payloadFingerprint: FINGERPRINT,
    importedAtMs: 1_764_000_000_000,
  };
}

/** 用程式建立的測試稿庫（不碰真實稿）：一個原章 ch-1。 */
async function baseBytes(): Promise<Uint8Array> {
  return writeBookBytes(null, INFO, [node('ch-1', '第一章', '【範例】原文')], [], []);
}

async function load(bytes: Uint8Array) {
  return readBookBytes('x.db', bytes, 'k');
}

/** 另一個分頁追加日日寫章與紀錄後的稿子位元組。 */
async function withReceivedChapter(start: Uint8Array): Promise<Uint8Array> {
  return writeBookBytes(
    start,
    INFO,
    [node('ch-1', '第一章', '【範例】原文'), node('ch-dw', '2026-11-25　範例：晴天', '今天去散步。')],
    [],
    [],
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { records: [rec('w1', 'ch-dw')] },
  );
}

function recordsOf(book: Awaited<ReturnType<typeof load>>): DailyWriteWorkRecord[] {
  return book.dailyWrite?.kind === 'ok' ? book.dailyWrite.records : [];
}

describe('WO-145 返工 1：舊分頁存檔不蓋掉剛收到的章', () => {
  it('舊分頁（沒看過新章）存檔：補回新章，來源紀錄仍與目錄一致，同篇再傳仍略過', async () => {
    const received = await withReceivedChapter(await baseBytes());
    const afterOldSave = await writeBookBytes(
      received,
      INFO,
      [node('ch-1', '第一章', '【範例】舊分頁新寫的正文')],
      [],
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      new Set(['ch-1']),
    );
    const final = await load(afterOldSave);
    expect(final.tree.map((n) => n.id)).toEqual(['ch-1', 'ch-dw']);
    expect(final.tree[0]!.content).toBe('【範例】舊分頁新寫的正文');
    expect(final.tree[1]!.content).toBe('今天去散步。');
    const records = recordsOf(final);
    expect(records.map((r) => r.latestChapterId)).toEqual(['ch-dw']);

    const plan = planDailyWriteReceive(
      [WORK],
      new Map(records.map((r) => [r.sourceWorkId, r])),
      final.tree.map((n) => n.title),
    );
    expect(plan.additions).toHaveLength(0);
    expect(plan.skippedUnchanged).toBe(1);

    // 舊分頁再存一次（補回的章不算本分頁看過，仍受保護）。
    const again = await writeBookBytes(
      afterOldSave,
      INFO,
      [node('ch-1', '第一章', '【範例】舊分頁又寫了一些')],
      [],
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      new Set(['ch-1']),
    );
    expect((await load(again)).tree.map((n) => n.id)).toEqual(['ch-1', 'ch-dw']);
  });

  it('作家在本分頁刪掉（本分頁看過的）日日寫章：照辦，並移除過期紀錄，同篇再傳會重新建章', async () => {
    const received = await withReceivedChapter(await baseBytes());
    const afterDelete = await writeBookBytes(
      received,
      INFO,
      [node('ch-1', '第一章', '【範例】原文')],
      [],
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      new Set(['ch-1', 'ch-dw']),
    );
    const final = await load(afterDelete);
    expect(final.tree.map((n) => n.id)).toEqual(['ch-1']);
    const records = recordsOf(final);
    expect(records).toEqual([]);
    const plan = planDailyWriteReceive(
      [WORK],
      new Map(records.map((r) => [r.sourceWorkId, r])),
      final.tree.map((n) => n.title),
    );
    expect(plan.additions).toHaveLength(1);
  });

  it('沒有日日寫附加表的稿子：存檔行為不變，也不建表', async () => {
    const start = await baseBytes();
    const out = await writeBookBytes(
      start,
      INFO,
      [node('ch-1', '第一章', '改過')],
      [],
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      new Set(['ch-1']),
    );
    const final = await load(out);
    expect(final.dailyWrite).toEqual({ kind: 'absent' });
    expect(final.tree.map((n) => n.content)).toEqual(['改過']);
  });
});

/** 記憶體稿庫：用 applyDailyWriteWorks 連傳，不碰真實稿。 */
function memoryShelf() {
  let bytes: Uint8Array | null = null;
  let key = '';
  let ms = 1_764_000_000_000;
  const deps: ApplyDeps = {
    loadBooks: async () => (bytes ? [await readBookBytes('x.db', bytes, key)] : []),
    saveBook: async (k, _f, _t, info, tree, cards, logs, _m, _p, _i, _e, _b, _tr, _v, dailyWrite) => {
      key = k;
      bytes = await writeBookBytes(bytes, info, tree, cards, logs, undefined, undefined, undefined, undefined, undefined, dailyWrite);
      return bytes;
    },
    nowMs: () => (ms += 1000),
    bookGoal: () => 1000,
  };
  return { deps, get: () => bytes!, set: (b: Uint8Array) => { bytes = b; } };
}

describe('WO-145 第二輪返工：同一篇連傳兩次，舊分頁存檔兩章都保住', () => {
  const WORK2: DailyWriteWork = { ...WORK, body: '今天去散步，又多寫了一段。' };

  async function setup() {
    const shelf = memoryShelf();
    // 舊分頁 A 開著：書裡先有一章（起頭），A 記下自己看過的目錄。
    await applyDailyWriteWorks([{ ...WORK, sourceWorkId: 'w0', title: '範例：起頭' }], shelf.deps);
    const opened = await load(shelf.get());
    const knownIds = new Set(opened.tree.map((n) => n.id));
    const staleTree = opened.tree.map((n) => ({ ...n, content: '【範例】舊分頁新寫的正文' }));
    await applyDailyWriteWorks([WORK], shelf.deps);
    await applyDailyWriteWorks([WORK2], shelf.deps);
    return { shelf, knownIds, staleTree };
  }

  it('舊分頁存檔：章 1、章 2 都在、正文保住、紀錄與目錄一致，再傳未改仍略過', async () => {
    const { shelf, knownIds, staleTree } = await setup();
    const mid = await load(shelf.get());
    expect(mid.tree).toHaveLength(3);
    const [, ch1, ch2] = mid.tree;
    expect(ch2!.title).toContain('再次傳送');

    const saved = await writeBookBytes(shelf.get(), INFO, staleTree, [], [], undefined, undefined, undefined, undefined, undefined, undefined, knownIds);
    const final = await load(saved);
    expect(final.tree.map((n) => n.id)).toEqual([staleTree[0]!.id, ch1!.id, ch2!.id]);
    expect(final.tree[0]!.content).toBe('【範例】舊分頁新寫的正文');
    expect(final.tree[1]).toMatchObject({ title: ch1!.title, content: ch1!.content });
    expect(final.tree[2]).toMatchObject({ title: ch2!.title, content: ch2!.content });
    const records = recordsOf(final);
    const ids = new Set(final.tree.map((n) => n.id));
    expect(records.every((r) => ids.has(r.latestChapterId))).toBe(true);
    expect(records.find((r) => r.sourceWorkId === 'w1')!.latestChapterId).toBe(ch2!.id);

    // 再存一次仍受保護（補回的章不算本分頁看過）。
    const again = await writeBookBytes(saved, INFO, staleTree, [], [], undefined, undefined, undefined, undefined, undefined, undefined, knownIds);
    expect((await load(again)).tree).toHaveLength(3);

    // 再傳同一篇未改：略過。
    shelf.set(saved);
    const out = await applyDailyWriteWorks([WORK2], shelf.deps);
    expect(out).toMatchObject({ kind: 'applied', added: 0, skippedUnchanged: 1 });
  });

  it('本分頁看過的日日寫章被作家刪掉：照辦', async () => {
    const { shelf, knownIds, staleTree } = await setup();
    const mid = await load(shelf.get());
    const [, ch1, ch2] = mid.tree;
    const seen = new Set([...knownIds, ch1!.id, ch2!.id]);
    const saved = await writeBookBytes(shelf.get(), INFO, staleTree, [], [], undefined, undefined, undefined, undefined, undefined, undefined, seen);
    const final = await load(saved);
    expect(final.tree.map((n) => n.id)).toEqual([staleTree[0]!.id]);
    expect(recordsOf(final).every((r) => r.latestChapterId !== ch2!.id)).toBe(true);
  });
});
