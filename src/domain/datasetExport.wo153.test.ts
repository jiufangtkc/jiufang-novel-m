import { describe, expect, it } from 'vitest';
import {
  DATASET_UNTITLED_CARD,
} from '../copy/datasetExportCopy';
import {
  countDatasetCards,
  datasetCategoryOptions,
  datasetExportFilename,
  planDatasetExport,
  pruneDatasetSelection,
} from './datasetExport';
import { fakeBookNodes } from './testing/wo103FakeBook';
import {
  DATASET_BOOK_TITLE,
  DATASET_EMPTY_CATEGORY,
  DATASET_INSPIRATION,
  DELETED_CARD_TITLE,
  DELETED_CHILD_TITLE,
  HIDDEN_CARD_TITLE,
  datasetFixtureCards,
  datasetFixtureSource,
  deletedCardRecordFixture,
} from './testing/wo153DatasetFixture';

/**
 * WO-153：資料集匯出的規劃、檔名與排除規則。全部是程式組出的範例，不碰真稿或 .db。
 */

const NOW = new Date(2026, 11, 4, 14, 1);
const plan = (scope: 'all' | 'selected', selected?: string[], cards = datasetFixtureCards()) =>
  planDatasetExport({
    bookTitle: DATASET_BOOK_TITLE,
    source: datasetFixtureSource(cards),
    nodes: fakeBookNodes(),
    scope,
    selected: selected ? new Set(selected) : undefined,
  });

describe('WO-153 可選分類', () => {
  it('依 resolveVisibleCategories 的順序列出可見分類與活卡張數，不含 ai_chat；「靈感」與沒有卡的分類都在', () => {
    const options = datasetCategoryOptions(datasetFixtureSource());
    expect(options.map((item) => [item.id, item.name, item.count])).toEqual([
      ['summary', '本書綱要', 1],
      ['character', '角色', 5],
      ['world', '世界觀', 1],
      ['timeline', '時間軸', 2],
      [DATASET_INSPIRATION, '靈感', 1],
      [DATASET_EMPTY_CATEGORY, '空分類', 0],
    ]);
    expect(options.some((item) => item.id === 'ai_chat')).toBe(false);
  });

  it('清單開著時分類被刪掉：已選代碼會拿掉；範圍張數照目前勾選計算', () => {
    const options = datasetCategoryOptions(datasetFixtureSource());
    const pruned = pruneDatasetSelection(options, new Set(['character', 'gone-category', 'ai_chat']));
    expect([...pruned]).toEqual(['character']);
    expect(countDatasetCards(options, 'all', new Set())).toBe(10);
    expect(countDatasetCards(options, 'selected', new Set(['character', 'world']))).toBe(6);
    expect(countDatasetCards(options, 'selected', new Set())).toBe(0);
  });
});

describe('WO-153 規劃輸出內容', () => {
  it('整份：可見分類依畫面順序、有卡的才出大標題；角色分類的樹序與 buildCardTree 一致（母→子→孫，再下一張根卡）', () => {
    const result = plan('all');
    expect(result.sections.map((section) => section.categoryName)).toEqual([
      '本書綱要',
      '角色',
      '世界觀',
      '時間軸',
      '靈感',
    ]);
    expect(result.cardCount).toBe(10);
    const roles = result.sections.find((section) => section.categoryId === 'character')!;
    expect(roles.cards.map((entry) => [entry.title, entry.level])).toEqual([
      ['沈雨晴', 0],
      ['隨身物品', 1],
      ['哨子', 2],
      [DATASET_UNTITLED_CARD, 0],
      ['陳舟', 0],
    ]);
  });

  it('收合狀態不影響輸出：母卡 is_collapsed = 1，子卡與孫卡仍在', () => {
    const cards = datasetFixtureCards();
    expect(cards.find((item) => item.id === 'ch-1')!.is_collapsed).toBe(1);
    const roles = plan('all').sections.find((section) => section.categoryId === 'character')!;
    expect(roles.cards.map((entry) => entry.title)).toEqual(expect.arrayContaining(['隨身物品', '哨子']));
  });

  it('只選一個分類：只輸出該分類（含子卡）；選兩個以上：輸出不含未勾分類', () => {
    const one = plan('selected', ['character']);
    expect(one.sections.map((section) => section.categoryName)).toEqual(['角色']);
    expect(one.cardCount).toBe(5);
    expect(one.chosen).toEqual([{ id: 'character', name: '角色' }]);

    const two = plan('selected', ['world', 'character']);
    // 順序依畫面，不依勾選順序
    expect(two.sections.map((section) => section.categoryName)).toEqual(['角色', '世界觀']);
    expect(JSON.stringify(two)).not.toContain('燈塔熄滅');
    expect(JSON.stringify(two)).not.toContain('本書綱要');
  });

  it('ai_chat 與其他隱藏分類不出現，就算被塞進已選集合也不出；活著的「靈感」自訂分類會被納入', () => {
    const all = plan('all');
    expect(JSON.stringify(all)).not.toContain(HIDDEN_CARD_TITLE);
    expect(JSON.stringify(all)).not.toContain('不該出現的對話');
    const forced = plan('selected', ['ai_chat']);
    expect(forced.cardCount).toBe(0);
    expect(forced.chosen).toEqual([]);
    expect(all.sections.some((section) => section.categoryName === '靈感')).toBe(true);
    const inspiration = all.sections.find((section) => section.categoryId === DATASET_INSPIRATION)!;
    expect(inspiration.cards.map((entry) => entry.title)).toEqual(['點子一']);
  });

  it('只存在於最近刪除紀錄的卡（含子樹）不會進輸出；活卡正常輸出', () => {
    const record = deletedCardRecordFixture();
    // 規劃只吃活卡清單；刪除紀錄即使同分類、同層級，也不會經過這裡
    const result = plan('all');
    const text = JSON.stringify(result);
    for (const title of [DELETED_CARD_TITLE, DELETED_CHILD_TITLE]) expect(text).not.toContain(title);
    for (const dead of record.cards) expect(text).not.toContain(dead.content);
    expect(text).toContain('沈雨晴');
    // 同一張卡刪掉前在、刪掉後不在
    const withCard = [...datasetFixtureCards(), ...record.cards];
    expect(JSON.stringify(plan('all', undefined, withCard))).toContain(DELETED_CARD_TITLE);
    expect(JSON.stringify(plan('all', undefined, datasetFixtureCards()))).not.toContain(DELETED_CARD_TITLE);
  });

  it('沒有活卡的分類整段略過；全部略過就是空規劃（不組檔、不交付）', () => {
    const onlyEmpty = plan('selected', [DATASET_EMPTY_CATEGORY]);
    expect(onlyEmpty.sections).toEqual([]);
    expect(onlyEmpty.cardCount).toBe(0);
    expect(onlyEmpty.chosen).toEqual([{ id: DATASET_EMPTY_CATEGORY, name: '空分類' }]);
    expect(plan('all', undefined, []).cardCount).toBe(0);
    expect(plan('all', undefined, []).sections).toEqual([]);
    expect(plan('selected', []).cardCount).toBe(0);
    // 全部卡都只在隱藏分類
    const hiddenOnly = datasetFixtureCards().filter((item) => item.category === 'ai_chat');
    expect(plan('all', undefined, hiddenOnly).cardCount).toBe(0);
  });

  it('時間軸補充行：有故事時間、對得上的章名、已排序才輸出；空值與失效章 id 不輸出，也不印內部代號', () => {
    const timeline = plan('all').sections.find((section) => section.categoryId === 'timeline')!;
    expect(timeline.cards[0]!.supplements).toEqual(['故事時間：十年前・冬', '出現在哪一章：第一章　燈號', '故事裡第 1 件']);
    expect(timeline.cards[1]!.supplements).toEqual([]);
    expect(JSON.stringify(timeline)).not.toContain('gone-chapter');
    expect(JSON.stringify(plan('all'))).not.toContain('"c1"');
  });

  it('故事順序只接受 0 以上的整數：0 是第 1 件、5 是第 6 件；負數、小數、NaN、字串都不寫', () => {
    const base = datasetFixtureCards().filter((item) => item.category === 'timeline');
    const orderLine = (timelineOrder: unknown) => {
      const cards = base.map((item) => ({ ...item, timelineOrder: timelineOrder as number }));
      return plan('selected', ['timeline'], cards).sections[0]!.cards[1]!.supplements.filter((line) => line.startsWith('故事裡第'));
    };
    expect(orderLine(0)).toEqual(['故事裡第 1 件']);
    expect(orderLine(5)).toEqual(['故事裡第 6 件']);
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', null, undefined]) expect(orderLine(bad)).toEqual([]);
  });

  it('只有時間軸分類才補充行：別的分類即使帶著這幾個欄位也不寫', () => {
    const cards = datasetFixtureCards().map((item) =>
      item.id === 'ch-3' ? { ...item, storyTime: '不該寫', chapterId: 'c1', timelineOrder: 3 } : item,
    );
    const roles = plan('all', undefined, cards).sections.find((section) => section.categoryId === 'character')!;
    for (const entry of roles.cards) expect(entry.supplements).toEqual([]);
  });

  it('空標題用後備字；空內容保持空字串，不塞「這張卡片還沒有內容。」；內容原文不 trim', () => {
    const roles = plan('all').sections.find((section) => section.categoryId === 'character')!;
    const blank = roles.cards.find((entry) => entry.title === DATASET_UNTITLED_CARD)!;
    expect(blank.content).toBe('');
    expect(JSON.stringify(plan('all'))).not.toContain('這張卡片還沒有內容');
    const cards = datasetFixtureCards().map((item) => (item.id === 'sm-1' ? { ...item, content: '\n　　前面空行與全形空格\n\n' } : item));
    expect(plan('all', undefined, cards).sections[0]!.cards[0]!.content).toBe('\n　　前面空行與全形空格\n\n');
  });

  it('規劃不寫入收合狀態、未知欄位、排序欄與預設色；自選色不以原始大寫寫入', () => {
    const cards = datasetFixtureCards().map((item) => (item.id === 'ch-3' ? { ...item, extraColumns: { secret: '不該出現的欄位' } } : item));
    const text = JSON.stringify(plan('all', undefined, cards));
    // WO-154 起規劃內會保留網頁用的 id、parentId 與非預設色；Word 檔不寫這些，見 datasetDocx.wo153。
    for (const leak of ['FF0000', '#3C3F41', 'is_collapsed', '不該出現的欄位', 'sort_order']) {
      expect(text).not.toContain(leak);
    }
  });

  it('標題裡的換行換成空白、去掉首尾空白', () => {
    const cards = datasetFixtureCards().map((item) => (item.id === 'sm-1' ? { ...item, title: '  第一行\n第二行  ' } : item));
    expect(plan('all', undefined, cards).sections[0]!.cards[0]!.title).toBe('第一行 第二行');
  });
});

describe('WO-153 檔名', () => {
  it('整份：書名_資料集_YYYYMMDD-HHMM.docx', () => {
    expect(datasetExportFilename(DATASET_BOOK_TITLE, 'all', [], NOW)).toBe('霧港範例_資料集_20261204-1401.docx');
  });

  it('只選一個分類：帶分類顯示名稱；選兩個以上：帶「自選分類」', () => {
    expect(datasetExportFilename(DATASET_BOOK_TITLE, 'selected', [{ name: '角色' }], NOW)).toBe('霧港範例_資料集_角色_20261204-1401.docx');
    expect(datasetExportFilename(DATASET_BOOK_TITLE, 'selected', [{ name: '角色' }, { name: '世界觀' }], NOW)).toBe(
      '霧港範例_資料集_自選分類_20261204-1401.docx',
    );
    expect(datasetExportFilename(DATASET_BOOK_TITLE, 'selected', [{ name: '靈感' }], NOW)).toBe('霧港範例_資料集_靈感_20261204-1401.docx');
  });

  it('書名與分類名裡不能當檔名的符號會清掉，不可含路徑字元；書名空白用既有後備名', () => {
    const name = datasetExportFilename('霧港/假稿:測試?<書名>', 'selected', [{ name: '角色/主角:*' }], NOW);
    expect(name).toMatch(/\.docx$/);
    expect(name.slice(0, -'.docx'.length)).not.toMatch(/[\\/:*?"<>|]/);
    expect(datasetExportFilename('   ', 'all', [], NOW)).toBe('未命名稿子_資料集_20261204-1401.docx');
  });

  it('過長時先縮短書名，必要時再縮短分類名，完整檔名不超過 255 位元組', () => {
    const encoder = new TextEncoder();
    const longTitle = '霧'.repeat(300);
    const longCategory = '分'.repeat(300);
    for (const [scope, chosen] of [
      ['all', []],
      ['selected', [{ name: longCategory }]],
      ['selected', [{ name: '角色' }, { name: '世界觀' }]],
    ] as const) {
      const name = datasetExportFilename(longTitle, scope, chosen, NOW);
      expect(encoder.encode(name).length).toBeLessThanOrEqual(255);
      expect(name).toMatch(/_資料集.*_20261204-1401\.docx$/);
    }
    // 只有書名很長時，分類名完整保留
    expect(datasetExportFilename(longTitle, 'selected', [{ name: '角色' }], NOW)).toContain('_資料集_角色_20261204-1401.docx');
  });
});
