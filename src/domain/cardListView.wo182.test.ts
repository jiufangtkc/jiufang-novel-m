import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_CARDS, type DemoCard } from '../data/demoCards';
import type { FileCard } from '../db/projectFile';
import {
  buildCardListView,
  collectParentCardIds,
  compareCardTitleZhHant,
  filterCardTree,
  getBulkCollapseAction,
  isCardSortMode,
  resolveCardModifiedTime,
  sortCardTree,
} from './cardListView';
import {
  buildCardTree,
  cardsViewReducer,
  DEFAULT_CARD_COLOR,
  initialCardsViewState,
  type CardsViewState,
} from './cards';
import {
  CARD_LIST_PREFS_PREFIX,
  CARD_LIST_PREFS_VERSION,
  cardListPrefsKey,
  readCardListPrefs,
  resetCardListPrefsCache,
  touchCardModified,
  writeCardSortMode,
  type CardListPrefsStore,
} from '../state/cardListPrefs';

const SHEN_ID = '20000000-0000-4000-8000-000000000001'; // 【範例】沈雨晴
const WATCH_ID = '20000000-0000-4000-8000-000000000002'; // 【範例】隨身舊懷錶
const PHOTO_ID = '20000000-0000-4000-8000-000000000003'; // 【範例】懷錶夾層的黑白照片
const LU_ID = '20000000-0000-4000-8000-000000000004'; // 【範例】陸明遠
const CHEN_ID = '20000000-0000-4000-8000-000000000005'; // 【範例】陳國輝

function makeCard(overrides: Partial<FileCard> & { id: string }): FileCard {
  return {
    parent_id: null,
    category: 'character',
    title: '【範例】卡片',
    content: '【範例】內容',
    color: DEFAULT_CARD_COLOR,
    is_collapsed: 0,
    sort_order: 0,
    ...overrides,
  };
}

function createMemoryStore(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  const store: CardListPrefsStore & {
    data: Record<string, string>;
    failGet: boolean;
    failSet: boolean;
  } = {
    data,
    failGet: false,
    failSet: false,
    getItem(key) {
      if (store.failGet) throw new Error('讀取失敗（測試）');
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key]! : null;
    },
    setItem(key, value) {
      if (store.failSet) throw new Error('寫入失敗（測試）');
      data[key] = value;
    },
    removeItem(key) {
      delete data[key];
    },
  };
  return store;
}

describe('WO-182：資料集卡片快速篩選（filterCardTree / buildCardListView）', () => {
  const characterCards: DemoCard[] = [
    ...DEMO_CARDS.filter((c) => c.category === 'character'),
    {
      id: '20000000-0000-4000-8000-000000000006',
      parent_id: null,
      category: 'character',
      title: '【範例】Harbor Master',
      content: '掌管 Alpha 碼頭的通訊紀錄',
      color: DEFAULT_CARD_COLOR,
      is_collapsed: 0,
      sort_order: 99,
    },
  ];
  const tree = buildCardTree(characterCards, 'character');

  it('可依關鍵字篩選卡片標題與內容，且不分大小寫、忽略前後空白', () => {
    const byTitle = buildCardListView(tree, {
      query: '  harbor  ',
      collapsedIds: new Set(),
    });
    expect(byTitle.hasActiveSearch).toBe(true);
    expect(byTitle.totalMatchCount).toBe(1);
    expect(byTitle.rows.map((r) => r.card.id)).toEqual(['20000000-0000-4000-8000-000000000006']);

    const byContent = buildCardListView(tree, {
      query: 'ALPHA',
      collapsedIds: new Set(),
    });
    expect(byContent.totalMatchCount).toBe(1);
    expect(byContent.rows.map((r) => r.card.id)).toEqual(['20000000-0000-4000-8000-000000000006']);
  });

  it('命中孫卡片時自動帶出所有父層卡片並強制展開，即使父層原本處於收合狀態', () => {
    const collapsed = new Set([SHEN_ID, WATCH_ID]);
    const filtered = filterCardTree(tree, '黑白照片');
    expect(filtered.matchedIds.has(PHOTO_ID)).toBe(true);
    expect(filtered.autoExpandedIds.has(SHEN_ID)).toBe(true);
    expect(filtered.autoExpandedIds.has(WATCH_ID)).toBe(true);

    const view = buildCardListView(tree, {
      query: '黑白照片',
      collapsedIds: collapsed,
    });
    expect(view.rows.map((r) => r.card.id)).toEqual([SHEN_ID, WATCH_ID, PHOTO_ID]);
    expect(view.rows[0].isExpanded).toBe(true);
    expect(view.rows[1].isExpanded).toBe(true);
    expect(view.totalMatchCount).toBe(1);
  });

  it('清除搜尋後恢復完整清單與原本的收合狀態，查無結果時回傳空清單', () => {
    const collapsed = new Set([SHEN_ID]);
    const noMatch = buildCardListView(tree, {
      query: '根本不存在的關鍵字XYZ',
      collapsedIds: collapsed,
    });
    expect(noMatch.hasActiveSearch).toBe(true);
    expect(noMatch.totalMatchCount).toBe(0);
    expect(noMatch.rows).toEqual([]);

    const cleared = buildCardListView(tree, {
      query: '   ',
      collapsedIds: collapsed,
    });
    expect(cleared.hasActiveSearch).toBe(false);
    expect(cleared.rows.map((r) => r.card.id)).toEqual([
      SHEN_ID,
      LU_ID,
      CHEN_ID,
      '20000000-0000-4000-8000-000000000006',
    ]);
    expect(cleared.rows[0].isExpanded).toBe(false);
  });
});

describe('WO-182：資料集卡片排序切換（sortCardTree）', () => {
  const sampleCards: FileCard[] = [
    makeCard({ id: 'p-1', title: '【範例】第 10 號角色', sort_order: 1 }),
    makeCard({ id: 'p-1-c1', parent_id: 'p-1', title: '【範例】乙子卡', sort_order: 1 }),
    makeCard({
      id: 'p-1-c2',
      parent_id: 'p-1',
      title: '【範例】甲子卡',
      sort_order: 2,
      extraColumns: { updated_at: '2026-12-20T10:00:00Z' },
    }),
    makeCard({ id: 'p-2', title: '【範例】第 2 號角色', sort_order: 2 }),
    makeCard({ id: 'p-3', title: '', sort_order: 3 }),
  ];

  it('預設順序依 sort_order 呈現，且不改動原本陣列順序', () => {
    const tree = buildCardTree(sampleCards, 'character');
    const sorted = sortCardTree(tree, 'default');
    expect(sorted.map((n) => n.card.id)).toEqual(['p-1', 'p-2', 'p-3']);
    expect(sorted[0].children.map((n) => n.card.id)).toEqual(['p-1-c1', 'p-1-c2']);
    expect(tree.map((n) => n.card.id)).toEqual(['p-1', 'p-2', 'p-3']);
  });

  it('最近修改依最新時間降序排列，同時支援本機 modifiedAt 與 extraColumns.updated_at，並維持父子階層', () => {
    const tree = buildCardTree(sampleCards, 'character');
    const modifiedAt: Record<string, number> = {
      'p-2': 5000,
      'p-3': 8000,
      'p-1-c1': Date.parse('2026-12-25T10:00:00Z'),
    };
    const sorted = sortCardTree(tree, 'recent', modifiedAt);
    expect(sorted.map((n) => n.card.id)).toEqual(['p-3', 'p-2', 'p-1']);
    expect(sorted[2].children.map((n) => n.card.id)).toEqual(['p-1-c1', 'p-1-c2']);

    expect(resolveCardModifiedTime(sampleCards[2], {})).toBe(Date.parse('2026-12-20T10:00:00Z'));
    expect(resolveCardModifiedTime(sampleCards[0], {})).toBe(0);
  });

  it('名稱順序採 zh-Hant（含數字自然順序），且維持同層父子階層', () => {
    const tree = buildCardTree(sampleCards, 'character');
    const sorted = sortCardTree(tree, 'name');
    expect(sorted.map((n) => n.card.id)).toEqual(['p-2', 'p-1', 'p-3']);
    // 依執行環境之 zh-Hant collator 順序比對（不寫死筆畫／拼音偏好，直接對齊 Intl.Collator）
    const expectedChildren = ['p-1-c1', 'p-1-c2'].sort((aId, bId) =>
      compareCardTitleZhHant(
        sampleCards.find((c) => c.id === aId)!.title,
        sampleCards.find((c) => c.id === bId)!.title,
      ),
    );
    expect(sorted[1].children.map((n) => n.card.id)).toEqual(expectedChildren);
    expect(compareCardTitleZhHant('【範例】第 2 號角色', '【範例】第 10 號角色')).toBeLessThan(0);
    expect(isCardSortMode('name')).toBe(true);
    expect(isCardSortMode('unknown')).toBe(false);
  });
});

describe('WO-182：全部展開／收合與 reducer 動作', () => {
  const charTree = buildCardTree(DEMO_CARDS, 'character');
  const summaryTree = buildCardTree(DEMO_CARDS, 'summary');

  it('collectParentCardIds 正確找出所有有子卡片的父層 ID，無子卡片分類回傳空陣列', () => {
    const parentIds = collectParentCardIds(charTree);
    expect(parentIds).toEqual([SHEN_ID, WATCH_ID]);
    expect(collectParentCardIds(summaryTree)).toEqual([]);
  });

  it('getBulkCollapseAction 依收合狀態切換 collapse-all／expand-all，無子卡片回傳 null', () => {
    const parentIds = collectParentCardIds(charTree);
    expect(getBulkCollapseAction([], new Set())).toBeNull();
    expect(getBulkCollapseAction(parentIds, new Set())).toBe('collapse-all');
    expect(getBulkCollapseAction(parentIds, new Set([SHEN_ID]))).toBe('collapse-all');
    expect(getBulkCollapseAction(parentIds, new Set([SHEN_ID, WATCH_ID]))).toBe('expand-all');
  });

  it('cardsViewReducer 的 COLLAPSE_ALL 與 EXPAND_ALL 不影響其他分類既有收合狀態', () => {
    const otherCategoryParent = '30000000-0000-4000-8000-000000000001';
    let state: CardsViewState = {
      ...initialCardsViewState,
      selectedCategoryId: 'character',
      collapsedIds: new Set([otherCategoryParent]),
    };

    state = cardsViewReducer(state, {
      type: 'COLLAPSE_ALL',
      cardIds: [SHEN_ID, WATCH_ID],
    });
    expect(state.collapsedIds.has(otherCategoryParent)).toBe(true);
    expect(state.collapsedIds.has(SHEN_ID)).toBe(true);
    expect(state.collapsedIds.has(WATCH_ID)).toBe(true);

    state = cardsViewReducer(state, {
      type: 'EXPAND_ALL',
      cardIds: [SHEN_ID, WATCH_ID],
    });
    expect(state.collapsedIds.has(otherCategoryParent)).toBe(true);
    expect(state.collapsedIds.has(SHEN_ID)).toBe(false);
    expect(state.collapsedIds.has(WATCH_ID)).toBe(false);
  });
});

describe('WO-182：本機排序模式與最近修改時間記憶（cardListPrefs）', () => {
  beforeEach(() => {
    resetCardListPrefsCache();
  });

  it('依書 ID 分開儲存排序模式與修改時間，且格式符合 version 1', () => {
    const store = createMemoryStore();
    expect(cardListPrefsKey('book-a')).toBe(`${CARD_LIST_PREFS_PREFIX}book-a`);

    writeCardSortMode('book-a', 'name', store);
    touchCardModified('book-a', 'c1', 1000, store);
    touchCardModified('book-a', 'c2', undefined, store);

    const saved = JSON.parse(store.data[cardListPrefsKey('book-a')]!);
    expect(saved.version).toBe(CARD_LIST_PREFS_VERSION);
    expect(saved.sortMode).toBe('name');
    expect(saved.modifiedAt.c1).toBe(1000);
    expect(saved.modifiedAt.c2).toBeGreaterThan(1000);

    resetCardListPrefsCache();
    expect(readCardListPrefs('book-a', store).sortMode).toBe('name');
    expect(readCardListPrefs('book-b', store).sortMode).toBe('default');
  });

  it('遇到壞 JSON、無效排序值或 storage 例外時安全退回且不拋錯', () => {
    const store = createMemoryStore({
      [cardListPrefsKey('bad-json')]: '{broken',
      [cardListPrefsKey('bad-sort')]: JSON.stringify({
        version: 1,
        sortMode: 'invalid',
        modifiedAt: { ok: 1234, bad: -5 },
      }),
    });

    expect(readCardListPrefs('bad-json', store)).toEqual({
      version: CARD_LIST_PREFS_VERSION,
      sortMode: 'default',
      modifiedAt: {},
    });
    expect(readCardListPrefs('bad-sort', store)).toEqual({
      version: CARD_LIST_PREFS_VERSION,
      sortMode: 'default',
      modifiedAt: { ok: 1234 },
    });

    store.failGet = true;
    store.failSet = true;
    expect(() => writeCardSortMode('book-fail', 'recent', store)).not.toThrow();
    expect(readCardListPrefs('book-fail', store).sortMode).toBe('recent');
  });
});
