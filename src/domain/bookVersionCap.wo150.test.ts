import { describe, expect, it } from 'vitest';
import {
  MANUSCRIPT_VERSION_BOOK_COUNT_LIMIT,
  MANUSCRIPT_VERSION_BOOK_NEAR_COUNT,
  MANUSCRIPT_VERSION_BOOK_NEAR_WORDS,
  MANUSCRIPT_VERSION_BOOK_WORDS_LIMIT,
  MANUSCRIPT_VERSION_CHAPTER_LIMIT,
  createManuscriptVersion,
  groupVersionsByChapter,
  listEvictableForBookCap,
  normalizeManuscriptVersions,
  restoreEvictedManuscriptVersions,
  saveAutoVersionBeforeRestore,
  saveManualVersion,
  summarizeBookVersionUsage,
  type ManuscriptVersion,
} from './manuscriptVersions';

const T0 = 1_764_000_000_000;

function mk(
  n: number,
  opts: { chapter?: string; content?: string; note?: string; source?: 'manual' | 'auto-before-restore' } = {},
): ManuscriptVersion {
  return createManuscriptVersion({
    version_id: `v-${String(n).padStart(5, '0')}`,
    chapter_id: opts.chapter ?? `c-${n}`,
    chapter_title_snapshot: `【範例】第 ${n} 章`,
    content: opts.content ?? `【範例】第 ${n} 版`,
    note: opts.note ?? '',
    source: opts.source ?? 'manual',
    saved_at_ms: T0 + n * 1000,
    sort_order: 0,
  });
}

/** 每章一份、共 count 份（不碰每章 20 份的關）。 */
function bookOf(count: number, opts: { noted?: (n: number) => boolean } = {}): ManuscriptVersion[] {
  return Array.from({ length: count }, (_, i) =>
    mk(i + 1, { note: opts.noted?.(i + 1) ? '手寫備註' : '' }),
  );
}

const newInput = (n: number, chapter = 'c-new', content = '【範例】新的一版') => ({
  version_id: `v-new-${n}`,
  chapter_id: chapter,
  chapter_title_snapshot: '【範例】新章',
  content,
  note: '',
  saved_at_ms: T0 + 9_000_000 + n,
});

describe('WO-150 全書版本用量', () => {
  it('常數照核准規格', () => {
    expect(MANUSCRIPT_VERSION_BOOK_COUNT_LIMIT).toBe(200);
    expect(MANUSCRIPT_VERSION_BOOK_WORDS_LIMIT).toBe(1_000_000);
    expect(MANUSCRIPT_VERSION_BOOK_NEAR_COUNT).toBe(160);
    expect(MANUSCRIPT_VERSION_BOOK_NEAR_WORDS).toBe(800_000);
    expect(MANUSCRIPT_VERSION_CHAPTER_LIMIT).toBe(20);
  });

  it('空清單：0 份 0 字，不接近也不到上限', () => {
    expect(summarizeBookVersionUsage([])).toEqual({
      count: 0,
      words: 0,
      isNearLimit: false,
      isAtOrOverLimit: false,
    });
  });

  it('份數：159 份未接近、160 份接近、200 份到上限、201 份超過', () => {
    expect(summarizeBookVersionUsage(bookOf(159)).isNearLimit).toBe(false);
    const at160 = summarizeBookVersionUsage(bookOf(160));
    expect(at160.isNearLimit).toBe(true);
    expect(at160.isAtOrOverLimit).toBe(false);
    const at200 = summarizeBookVersionUsage(bookOf(200));
    expect(at200.isAtOrOverLimit).toBe(true);
    expect(summarizeBookVersionUsage(bookOf(201)).count).toBe(201);
    expect(summarizeBookVersionUsage(bookOf(201)).isAtOrOverLimit).toBe(true);
  });

  it('字數：799,999 未接近、800,000 接近、剛好 1,000,000 到上限；兩道先到為準', () => {
    const big = (words: number) => [mk(1, { content: '字'.repeat(words) })];
    expect(summarizeBookVersionUsage(big(799_999)).isNearLimit).toBe(false);
    expect(summarizeBookVersionUsage(big(800_000)).isNearLimit).toBe(true);
    expect(summarizeBookVersionUsage(big(999_999)).isAtOrOverLimit).toBe(false);
    const exact = summarizeBookVersionUsage(big(1_000_000));
    expect(exact.words).toBe(1_000_000);
    expect(exact.isAtOrOverLimit).toBe(true);
    // 份數很少但字數先到
    expect(summarizeBookVersionUsage(big(1_000_001)).count).toBe(1);
    expect(summarizeBookVersionUsage(big(1_000_001)).isAtOrOverLimit).toBe(true);
  });
});

describe('WO-150 listEvictableForBookCap', () => {
  it('放得下時不清任何一份', () => {
    expect(listEvictableForBookCap(bookOf(199), 1, 10)).toEqual({ fits: true, evict: [] });
  });

  it('份數：已滿 200 份，只清最舊的 1 份', () => {
    const versions = bookOf(200);
    const plan = listEvictableForBookCap(versions, 1, 10);
    expect(plan.fits).toBe(true);
    expect(plan.evict.map((v) => v.version_id)).toEqual(['v-00001']);
  });

  it('有手寫備註者不在清單內，跳到下一份最舊且無備註者', () => {
    const versions = bookOf(200, { noted: (n) => n <= 2 });
    const plan = listEvictableForBookCap(versions, 1, 10);
    expect(plan.evict.map((v) => v.version_id)).toEqual(['v-00003']);
  });

  it('系統自動備註（回到舊版前自動保存）可被列為可清', () => {
    const versions = bookOf(200);
    versions[0] = mk(1, { source: 'auto-before-restore', note: '回到舊版前自動保存' });
    const plan = listEvictableForBookCap(versions, 1, 10);
    expect(plan.evict.map((v) => v.version_id)).toEqual(['v-00001']);
  });

  it('已超過上限的舊稿（205 份）：清到剛好放得下新的一份，只取最少筆數', () => {
    const plan = listEvictableForBookCap(bookOf(205), 1, 10);
    expect(plan.fits).toBe(true);
    expect(plan.evict).toHaveLength(6); // 205 - 6 + 1 = 200
  });

  it('字數先到：清到剛好讓字數放得下', () => {
    const versions = [
      mk(1, { content: '字'.repeat(400_000) }),
      mk(2, { content: '字'.repeat(400_000) }),
      mk(3, { content: '字'.repeat(199_000) }),
    ];
    // 合計 999,000；新增 5,000 → 需清掉最舊那份 400,000
    const plan = listEvictableForBookCap(versions, 1, 5_000);
    expect(plan.evict.map((v) => v.version_id)).toEqual(['v-00001']);
  });

  it('清完仍放不下：fits 為 false 且不列任何一筆（不得誤刪）', () => {
    const versions = bookOf(200, { noted: () => true });
    expect(listEvictableForBookCap(versions, 1, 10)).toEqual({ fits: false, evict: [] });
    // 只有一份可清、但字數需要清兩份以上
    const mixed = [
      mk(1, { content: '字'.repeat(5_000) }),
      mk(2, { content: '字'.repeat(990_000), note: '備註' }),
    ];
    expect(listEvictableForBookCap(mixed, 1, 20_000)).toEqual({ fits: false, evict: [] });
  });
});

describe('WO-150 saveManualVersion 全書層', () => {
  it('未滿：直接存，沒有清任何版本', () => {
    const result = saveManualVersion(bookOf(10), newInput(1));
    expect(result.kind).toBe('saved');
    if (result.kind !== 'saved') return;
    expect(result.versions).toHaveLength(11);
    expect(result.bookEvictedVersions).toEqual([]);
    expect(result.noticeCode).toBe('saved');
  });

  it('全書已滿且未確認：回傳 needs-confirm、清單一筆不動', () => {
    const existing = bookOf(200);
    const result = saveManualVersion(existing, newInput(1));
    expect(result.kind).toBe('needs-confirm');
    if (result.kind !== 'needs-confirm') return;
    expect(result.versions).toHaveLength(200);
    expect(result.bookEvictions.map((v) => v.version_id)).toEqual(['v-00001']);
  });

  it('已確認：清最舊一份後存入，回傳被清的清單', () => {
    const result = saveManualVersion(bookOf(200), newInput(1), { confirmBookEviction: true });
    expect(result.kind).toBe('saved');
    if (result.kind !== 'saved') return;
    expect(result.versions).toHaveLength(200);
    expect(result.versions.some((v) => v.version_id === 'v-00001')).toBe(false);
    expect(result.versions.some((v) => v.version_id === 'v-new-1')).toBe(true);
    expect(result.bookEvictedVersions.map((v) => v.version_id)).toEqual(['v-00001']);
    expect(result.evictedCount).toBe(1);
    expect(result.noticeCode).toBe('saved-evicted-book-oldest');
  });

  it('都有備註：blocked-full（全書原因），陣列不變，即使呼叫端已確認', () => {
    const existing = bookOf(200, { noted: () => true });
    for (const confirm of [false, true]) {
      const result = saveManualVersion(existing, newInput(1), { confirmBookEviction: confirm });
      expect(result.kind).toBe('blocked-full');
      if (result.kind !== 'blocked-full') return;
      expect(result.reasonCode).toBe('book-all-noted-full');
      expect(result.versions).toHaveLength(200);
      expect(result.versions.every((v) => v.note === '手寫備註')).toBe(true);
    }
  });

  it('每章 20 份仍先判：同章第 21 份走章級規則（自動清該章最舊），不問全書', () => {
    const chapter = Array.from({ length: 20 }, (_, i) => mk(i + 1, { chapter: 'c-same' }));
    const result = saveManualVersion(chapter, newInput(1, 'c-same'));
    expect(result.kind).toBe('saved');
    if (result.kind !== 'saved') return;
    expect(result.noticeCode).toBe('saved-evicted-oldest');
    expect(result.bookEvictedVersions).toEqual([]);
    expect(result.versions.filter((v) => v.chapter_id === 'c-same')).toHaveLength(20);
  });

  it('該章 20 份都有備註：回報該章原因（all-manual-noted-full），不是全書原因', () => {
    const chapter = Array.from({ length: 20 }, (_, i) =>
      mk(i + 1, { chapter: 'c-same', note: '備註' }),
    );
    const result = saveManualVersion(chapter, newInput(1, 'c-same'));
    expect(result.kind).toBe('blocked-full');
    if (result.kind !== 'blocked-full') return;
    expect(result.reasonCode).toBe('all-manual-noted-full');
  });

  it('全書已滿但該章未滿：走全書規則', () => {
    const existing = bookOf(200);
    const result = saveManualVersion(existing, newInput(1, 'c-5'));
    expect(result.kind).toBe('needs-confirm');
  });

  it('章級自動清掉一份後全書就放得下：不需要確認', () => {
    // 199 份其他章 + 同章 1 份... 這裡用：全書 200，其中同一章 20 份；同章再存一份，章級清 1 份後剛好 200
    const others = Array.from({ length: 180 }, (_, i) => mk(i + 1));
    const same = Array.from({ length: 20 }, (_, i) => mk(1000 + i, { chapter: 'c-same' }));
    const result = saveManualVersion([...others, ...same], newInput(1, 'c-same'));
    expect(result.kind).toBe('saved');
    if (result.kind !== 'saved') return;
    expect(result.bookEvictedVersions).toEqual([]);
    expect(result.versions).toHaveLength(200);
  });
});

describe('WO-150 回到舊版前自動保存不為全書上限丟版本', () => {
  it('全書已滿：自動保存照留，標記 bookOverLimit，沒有清任何一份', () => {
    const existing = bookOf(200);
    const result = saveAutoVersionBeforeRestore(existing, {
      version_id: 'v-auto-1',
      chapter_id: 'c-5',
      chapter_title_snapshot: '【範例】第 5 章',
      content: '【範例】回到舊版之前的內容',
      saved_at_ms: T0 + 9_000_000,
    });
    expect(result.kind).toBe('saved');
    if (result.kind !== 'saved') return;
    expect(result.versions).toHaveLength(201);
    expect(result.evictedCount).toBe(0);
    expect(result.bookOverLimit).toBe(true);
    expect(result.versions.some((v) => v.version_id === 'v-auto-1')).toBe(true);
  });

  it('全書未滿：bookOverLimit 為 false', () => {
    const result = saveAutoVersionBeforeRestore(bookOf(3), {
      version_id: 'v-auto-1',
      chapter_id: 'c-1',
      content: '【範例】內容',
      saved_at_ms: T0 + 9_000_000,
    });
    expect(result.kind === 'saved' && result.bookOverLimit).toBe(false);
  });
});

describe('WO-150 開啟已超過上限的舊資料不刪', () => {
  it('normalizeManuscriptVersions 不因超過全書上限而刪版本', () => {
    const raw = bookOf(230).map((v) => ({ ...v }));
    expect(normalizeManuscriptVersions(raw)).toHaveLength(230);
  });
});

describe('WO-150 復原與分組', () => {
  it('restoreEvictedManuscriptVersions 原樣放回，已存在者略過', () => {
    const base = bookOf(5);
    const evicted = [mk(100), mk(101), base[0]!];
    const result = restoreEvictedManuscriptVersions(base, evicted);
    expect(result.restoredCount).toBe(2);
    expect(result.versions).toHaveLength(7);
  });

  it('groupVersionsByChapter 列出章名、份數與最舊時間', () => {
    const groups = groupVersionsByChapter([
      mk(1, { chapter: 'a' }),
      mk(2, { chapter: 'a' }),
      mk(3, { chapter: 'b' }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ chapterId: 'a', count: 2, oldestSavedAtMs: T0 + 1000 });
    expect(groups[0]!.title).toBe('【範例】第 2 章');
  });
});
