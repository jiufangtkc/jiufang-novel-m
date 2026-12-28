import { displayCardTitle } from '../copy/userFacing';
import type { DemoCard } from '../data/demoCards';
import type { FileCard } from '../db/projectFile';
import { flattenVisibleCards, type CardTreeNode, type VisibleCardRow } from './cards';

/**
 * WO-182：資料集卡片清單的純前端篩選、排序與全部展開／收合邏輯。
 * 所有函式皆為純函式，不會更動傳入的陣列或物件，也不會變更資料庫內容。
 */

export type CardSortMode = 'default' | 'recent' | 'name';

export const CARD_SORT_MODES: readonly CardSortMode[] = ['default', 'recent', 'name'];

export function isCardSortMode(value: unknown): value is CardSortMode {
  return value === 'default' || value === 'recent' || value === 'name';
}

export type CardBulkCollapseAction = 'collapse-all' | 'expand-all';

export interface FilteredCardTreeResult {
  nodes: CardTreeNode[];
  /** 因底下有子孫命中而需暫時自動展開的父卡片 ID */
  autoExpandedIds: Set<string>;
  /** 標題或內容本身命中關鍵字的卡片 ID */
  matchedIds: Set<string>;
}

export interface CardListViewOptions {
  query?: string;
  sortMode?: CardSortMode;
  collapsedIds: ReadonlySet<string>;
  modifiedAt?: Readonly<Record<string, number>>;
}

export interface CardListViewResult {
  rows: VisibleCardRow[];
  hasActiveSearch: boolean;
  totalMatchCount: number;
  autoExpandedIds: Set<string>;
  matchedIds: Set<string>;
}

const MODIFIED_EXTRA_KEYS = [
  'updated_at',
  'updatedAt',
  'modified_at',
  'modifiedAt',
  'created_at',
  'createdAt',
] as const;

const zhHantCollator = new Intl.Collator('zh-Hant', {
  sensitivity: 'base',
  numeric: true,
});

function parseTimestampValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const asNumber = Number(trimmed);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return asNumber;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 0;
}

/** 判斷單張卡片的標題或內容是否符合已轉小寫且去除頭尾空白的關鍵字。 */
export function cardMatchesQuery(card: DemoCard, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const title = (card.title ?? '').toLowerCase();
  const content = (card.content ?? '').toLowerCase();
  return title.includes(normalizedQuery) || content.includes(normalizedQuery);
}

function cloneTreeNode(node: CardTreeNode): CardTreeNode {
  return {
    card: node.card,
    level: node.level,
    children: node.children.map(cloneTreeNode),
  };
}

/**
 * 依關鍵字篩選卡片樹：
 * - 不分大小寫比對卡片標題與內容
 * - 若子卡片或孫卡片命中，會自動保留其所有父層卡片並將父層加入 autoExpandedIds
 */
export function filterCardTree(
  nodes: readonly CardTreeNode[],
  query: string,
): FilteredCardTreeResult {
  const normalizedQuery = query.trim().toLowerCase();
  const autoExpandedIds = new Set<string>();
  const matchedIds = new Set<string>();

  if (!normalizedQuery) {
    return {
      nodes: nodes.map(cloneTreeNode),
      autoExpandedIds,
      matchedIds,
    };
  }

  function filterNode(node: CardTreeNode): CardTreeNode | null {
    const selfMatched = cardMatchesQuery(node.card, normalizedQuery);
    const filteredChildren: CardTreeNode[] = [];

    for (const child of node.children) {
      const keptChild = filterNode(child);
      if (keptChild) {
        filteredChildren.push(keptChild);
      }
    }

    if (selfMatched) {
      matchedIds.add(node.card.id);
    }

    if (!selfMatched && filteredChildren.length === 0) {
      return null;
    }

    if (filteredChildren.length > 0) {
      autoExpandedIds.add(node.card.id);
    }

    return {
      card: node.card,
      level: node.level,
      children: filteredChildren,
    };
  }

  const resultNodes: CardTreeNode[] = [];
  for (const node of nodes) {
    const kept = filterNode(node);
    if (kept) {
      resultNodes.push(kept);
    }
  }

  return {
    nodes: resultNodes,
    autoExpandedIds,
    matchedIds,
  };
}

/**
 * 解析卡片的最近修改時間戳記（毫秒）：
 * - 優先讀取本機偏好紀錄中的 modifiedAt
 * - 若卡片 extraColumns 帶有時間欄位（例如電腦版 .db 附加的 updated_at），一併納入比較取較新者
 * - 兩者皆無時回傳 0
 */
export function resolveCardModifiedTime(
  card: DemoCard | FileCard,
  localModifiedAt?: Readonly<Record<string, number>>,
): number {
  const localValue = localModifiedAt ? parseTimestampValue(localModifiedAt[card.id]) : 0;
  let extraValue = 0;

  if ('extraColumns' in card && card.extraColumns) {
    for (const key of MODIFIED_EXTRA_KEYS) {
      const candidate = parseTimestampValue(card.extraColumns[key]);
      if (candidate > extraValue) {
        extraValue = candidate;
      }
    }
  }

  return Math.max(localValue, extraValue);
}

/** 以臺灣繁體中文語系（zh-Hant）比較兩張卡片的顯示名稱，並支援數字自然順序。 */
export function compareCardTitleZhHant(aTitle: string, bTitle: string): number {
  return zhHantCollator.compare(displayCardTitle(aTitle), displayCardTitle(bTitle));
}

function compareDefaultOrder(a: CardTreeNode, b: CardTreeNode): number {
  return a.card.sort_order - b.card.sort_order || a.card.id.localeCompare(b.card.id);
}

/**
 * 遞迴對每一層（頂層與各層子卡片）的同層節點進行排序，維持原本父子階層。
 */
export function sortCardTree(
  nodes: readonly CardTreeNode[],
  sortMode: CardSortMode,
  modifiedAt?: Readonly<Record<string, number>>,
): CardTreeNode[] {
  const sorted = [...nodes].sort((a, b) => {
    if (sortMode === 'recent') {
      const diff =
        resolveCardModifiedTime(b.card, modifiedAt) -
        resolveCardModifiedTime(a.card, modifiedAt);
      if (diff !== 0) return diff;
    } else if (sortMode === 'name') {
      const diff = compareCardTitleZhHant(a.card.title, b.card.title);
      if (diff !== 0) return diff;
    }
    return compareDefaultOrder(a, b);
  });

  return sorted.map((node) => ({
    card: node.card,
    level: node.level,
    children: sortCardTree(node.children, sortMode, modifiedAt),
  }));
}

/** 遞迴收集所有具有子卡片的父層卡片 ID。 */
export function collectParentCardIds(nodes: readonly CardTreeNode[]): string[] {
  const ids: string[] = [];

  function walk(node: CardTreeNode) {
    if (node.children.length > 0) {
      ids.push(node.card.id);
      for (const child of node.children) {
        walk(child);
      }
    }
  }

  for (const node of nodes) {
    walk(node);
  }

  return ids;
}

/**
 * 判斷一鍵展開／收合按鈕應該執行哪個動作：
 * - 沒有任何父卡片（沒有子卡片）時回傳 null
 * - 全部父卡片都已收合時回傳 'expand-all'
 * - 其他情況（全部展開或部分展開）回傳 'collapse-all'
 */
export function getBulkCollapseAction(
  parentIds: readonly string[],
  collapsedIds: ReadonlySet<string>,
): CardBulkCollapseAction | null {
  if (parentIds.length === 0) return null;
  const allCollapsed = parentIds.every((id) => collapsedIds.has(id));
  return allCollapsed ? 'expand-all' : 'collapse-all';
}

/**
 * 結合關鍵字篩選、同層排序與自動展開父層，產出卡片清單實際渲染的列。
 */
export function buildCardListView(
  tree: readonly CardTreeNode[],
  options: CardListViewOptions,
): CardListViewResult {
  const query = options.query ?? '';
  const sortMode = options.sortMode ?? 'default';
  const hasActiveSearch = query.trim().length > 0;

  const filtered = filterCardTree(tree, query);
  const sortedNodes = sortCardTree(filtered.nodes, sortMode, options.modifiedAt);

  let effectiveCollapsedIds: ReadonlySet<string> = options.collapsedIds;
  if (filtered.autoExpandedIds.size > 0) {
    const expanded = new Set(options.collapsedIds);
    for (const id of filtered.autoExpandedIds) {
      expanded.delete(id);
    }
    effectiveCollapsedIds = expanded;
  }

  return {
    rows: flattenVisibleCards(sortedNodes, effectiveCollapsedIds),
    hasActiveSearch,
    totalMatchCount: filtered.matchedIds.size,
    autoExpandedIds: filtered.autoExpandedIds,
    matchedIds: filtered.matchedIds,
  };
}
