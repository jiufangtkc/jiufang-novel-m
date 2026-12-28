/**
 * WO-182：資料集卡片清單快速搜尋、排序與全部展開／收合介面文案（臺灣繁體中文）。
 */

export const CARDS_SEARCH_PLACEHOLDER = '搜尋卡片標題或內容';
export const CARDS_SEARCH_ARIA = '搜尋卡片標題或內容';
export const CARDS_SEARCH_CLEAR_ARIA = '清除搜尋';
export const CARDS_SEARCH_CLEAR_BUTTON = '清除搜尋';

export function cardsSearchEmptyHint(keyword: string): string {
  return `找不到符合「${keyword}」的卡片。`;
}

export function cardsSearchCountLabel(count: number): string {
  return `找到 ${count} 張符合的卡片`;
}

export const CARDS_SORT_GROUP_ARIA = '卡片排序方式';
export const CARDS_SORT_DEFAULT_LABEL = '預設順序';
export const CARDS_SORT_RECENT_LABEL = '最近修改';
export const CARDS_SORT_NAME_LABEL = '名稱順序';
export const CARDS_SORT_DRAG_DISABLED_HINT = '手動拖曳階層僅在「預設順序」啟用';

export const CARDS_EXPAND_ALL_BUTTON = '全部展開';
export const CARDS_COLLAPSE_ALL_BUTTON = '全部收合';
export const CARDS_EXPAND_ALL_ARIA = '展開全部子卡片';
export const CARDS_COLLAPSE_ALL_ARIA = '收合全部子卡片';
