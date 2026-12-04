import type { FileCard } from '../../db/projectFile';
import type { DatasetSource } from '../datasetExport';

/**
 * WO-153 測試共用的範例資料集（全部是程式組出的範例，不是真稿，也不碰任何 .db）。
 * 涵蓋：四個內建分類、名稱為「靈感」的自訂分類、沒有卡的自訂分類、隱藏的 ai_chat、
 * 三層子卡（母卡→子卡→孫卡）、收合的母卡、空標題、空內容、時間軸補充欄位（有效章／失效章／未排序）、
 * 卡片顏色，以及只存在於「最近刪除」紀錄裡的卡。
 */
export const DATASET_BOOK_TITLE = '霧港範例';
export const DATASET_INSPIRATION = 'custom_a1b2c3d4';
export const DATASET_EMPTY_CATEGORY = 'custom_00000000';
export const DATASET_CATEGORY_ORDER = JSON.stringify([
  'summary',
  'character',
  'world',
  'timeline',
  DATASET_INSPIRATION,
  DATASET_EMPTY_CATEGORY,
  'ai_chat',
]);
export const DATASET_CATEGORIES_META = JSON.stringify({
  [DATASET_INSPIRATION]: '靈感',
  [DATASET_EMPTY_CATEGORY]: '空分類',
});

export const HIDDEN_CARD_TITLE = 'AI 秘密對話';
export const DELETED_CARD_TITLE = '已刪除的卡';
export const DELETED_CHILD_TITLE = '已刪除的子卡';

type Seed = Partial<FileCard> & Pick<FileCard, 'id' | 'category' | 'title'>;

const card = (seed: Seed): FileCard => ({
  parent_id: null,
  content: '',
  color: '#3C3F41',
  is_collapsed: 0,
  sort_order: 1,
  ...seed,
});

export function datasetFixtureCards(): FileCard[] {
  return [
    card({ id: 'sm-1', category: 'summary', title: '本書綱要', content: '一座靠燈號維生的港城。' }),
    card({
      id: 'ch-1',
      category: 'character',
      title: '沈雨晴',
      content: '燈塔守夫之女。\n\n**說話很輕**，習慣在霧裡數步數。',
      color: '#FF0000',
      is_collapsed: 1,
    }),
    card({ id: 'ch-1a', category: 'character', title: '隨身物品', parent_id: 'ch-1', content: '黃銅哨子' }),
    card({ id: 'ch-1aa', category: 'character', title: '哨子', parent_id: 'ch-1a', content: '刻著舊港編號。' }),
    card({ id: 'ch-2', category: 'character', title: '  ', content: '', sort_order: 2 }),
    card({ id: 'ch-3', category: 'character', title: '陳舟', content: '碼頭的舵手。', sort_order: 3 }),
    card({
      id: 'wd-1',
      category: 'world',
      title: '霧港',
      content: '# 地理\n霧港位於北岸。\n\n- 燈塔\n- 碼頭\n\n1. 甲\n2. 乙\n\n中間一段\n\n1. 丙',
    }),
    card({
      id: 'tl-1',
      category: 'timeline',
      title: '燈塔熄滅',
      content: '那一夜沒有光。',
      storyTime: '十年前・冬',
      chapterId: 'c1',
      timelineOrder: 0,
    }),
    card({
      id: 'tl-2',
      category: 'timeline',
      title: '重逢',
      storyTime: '  ',
      chapterId: 'gone-chapter',
      timelineOrder: null,
      sort_order: 2,
    }),
    card({ id: 'in-1', category: DATASET_INSPIRATION, title: '點子一', content: '用燈號傳話。' }),
    card({ id: 'ai-1', category: 'ai_chat', title: HIDDEN_CARD_TITLE, content: '不該出現的對話' }),
  ];
}

export function datasetFixtureSource(cards: readonly FileCard[] = datasetFixtureCards()): DatasetSource {
  return { cards, categoryOrder: DATASET_CATEGORY_ORDER, categoriesMeta: DATASET_CATEGORIES_META };
}

/** 最近刪除紀錄裡的卡（含子樹快照）；它們不在活卡清單裡，匯出絕不能出現。 */
export function deletedCardRecordFixture() {
  return {
    id: 'del-1',
    rootCardId: 'dx-1',
    title: DELETED_CARD_TITLE,
    category: 'character',
    parentId: null,
    index: 0,
    cards: [
      card({ id: 'dx-1', category: 'character', title: DELETED_CARD_TITLE, content: '已經刪掉的內容' }),
      card({ id: 'dx-2', category: 'character', title: DELETED_CHILD_TITLE, parent_id: 'dx-1', content: '子樹裡的內容' }),
    ],
    deletedAt: 1,
  };
}
