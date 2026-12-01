/**
 * WO-146：專有名詞自動補全之名稱索引與局部視窗比對（純函式，無 DOM 依賴）。
 *
 * 效能設計：
 * 1. 名稱索引僅在卡片陣列或分類設定身分變更時重建；打字、開章不重建。
 * 2. 每次比對只讀取游標前後最多 MAX_TERM_LENGTH（12）字元，絕不讀取整章正文、不跑全文正規表示式、不算字數。
 */
import type { DemoProject } from '../data/demo';
import { DEMO_CARDS, DEFAULT_PROJECT_CATEGORY_ORDER_RAW } from '../data/demoCards';
import type { FileCard } from '../db/projectFile';
import { QUICK_IDEA_CATEGORY_NAME } from '../copy/quickIdeaCopy';
import { termDuplicateLabel } from '../copy/termAutocompleteCopy';
import { getProjectCards, getProjectCategorySettings, type SampleState } from '../state/sampleStore';
import { isBuiltinSampleBook } from './builtinSampleBook';
import {
  CATEGORY_CHARACTER,
  CATEGORY_WORLD,
  isCustomCategory,
  isHiddenCategory,
  resolveVisibleCategories,
  type ResolvedCategoryItem,
} from './cardCategories';
import { buildCardTree, flattenVisibleCards, isCategoryHidden } from './cards';

export const DEMO_TITLE_PREFIX = '【範例】';
export const MAX_TERM_LENGTH = 12;
export const MIN_CJK_TRIGGER_LENGTH = 2;
export const MIN_ALNUM_TRIGGER_LENGTH = 3;
export const MAX_SUGGESTIONS = 3;

export interface IndexedTerm {
  readonly cardId: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly title: string;
  readonly titleLower: string;
  readonly displayLabel: string;
  readonly hasDuplicateTitle: boolean;
}

export interface TermAutocompleteIndex {
  readonly size: number;
  readonly maxLength: number;
  readonly exactLengths: readonly number[];
  readonly exactMap: ReadonlyMap<string, readonly IndexedTerm[]>;
  readonly prefixMap: ReadonlyMap<string, readonly IndexedTerm[]>;
}

/** 供單次比對只讀取游標鄰近小片段；原生 string 直接相容。 */
export interface TextSliceReader {
  readonly length: number;
  slice(start: number, end: number): string;
}

export type AutocompleteMatch =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'complete';
      readonly matchedLength: number;
      readonly matchedPrefix: string;
      readonly candidates: readonly IndexedTerm[];
    }
  | {
      readonly kind: 'view';
      readonly matchedText: string;
      readonly cards: readonly IndexedTerm[];
    };

export const EMPTY_AUTOCOMPLETE_MATCH: AutocompleteMatch = { kind: 'none' };

const EMPTY_CARDS: readonly FileCard[] = [];
const EMPTY_TERM_INDEX: TermAutocompleteIndex = {
  size: 0,
  maxLength: 0,
  exactLengths: [],
  exactMap: new Map(),
  prefixMap: new Map(),
};

const EMPTY_COLLAPSED: ReadonlySet<string> = new Set();
const ASCII_ONLY_REGEX = /^[\x00-\x7f]+$/;
const ASCII_ALNUM_PRESENT_REGEX = /[A-Za-z0-9]/;
const ASCII_ALNUM_CHAR_REGEX = /^[A-Za-z0-9]$/;

/** 去掉開頭的「【範例】」前綴；沒有此前綴則照原樣（僅修剪前後空白）。 */
export function normalizeTermTitle(rawTitle: string): string {
  const trimmed = rawTitle.trim();
  if (trimmed.startsWith(DEMO_TITLE_PREFIX)) {
    return trimmed.slice(DEMO_TITLE_PREFIX.length).trim();
  }
  return trimmed;
}

/** 中文至少 2 字、純英數（ASCII）至少 3 字母或數字才觸發。 */
export function meetsMinTriggerLength(query: string): boolean {
  if (query.length < MIN_CJK_TRIGGER_LENGTH) return false;
  if (ASCII_ONLY_REGEX.test(query)) {
    return query.length >= MIN_ALNUM_TRIGGER_LENGTH && ASCII_ALNUM_PRESENT_REGEX.test(query);
  }
  return true;
}

/** 只收錄角色、世界觀與非「靈感」之可見自訂分類；排除本書綱要、時間軸、AI 對話紀錄與靈感。 */
export function isEligibleCategory(cat: ResolvedCategoryItem): boolean {
  if (cat.id === CATEGORY_CHARACTER || cat.id === CATEGORY_WORLD) return true;
  if (!isCustomCategory(cat.id)) return false;
  if (isHiddenCategory(cat.id) || isCategoryHidden(cat.id)) return false;
  if (cat.name.trim() === QUICK_IDEA_CATEGORY_NAME) return false;
  return true;
}

/** 排除空白、超過 12 字、含全形／半形冒號、含換行，或過短無法觸發的卡片標題。 */
export function isEligibleTermTitle(title: string): boolean {
  if (!title) return false;
  if (title.length > MAX_TERM_LENGTH) return false;
  if (title.includes('：') || title.includes(':')) return false;
  if (title.includes('\r') || title.includes('\n')) return false;
  return meetsMinTriggerLength(title);
}

interface RawCandidate {
  cardId: string;
  categoryId: string;
  categoryName: string;
  title: string;
  titleLower: string;
}

/** 依資料集分類順序與卡片樹順序建立專有名詞補全／查看索引。 */
export function buildTermAutocompleteIndex(
  cards: readonly FileCard[],
  categories: readonly ResolvedCategoryItem[],
): TermAutocompleteIndex {
  const collected: RawCandidate[] = [];
  const titleCounts = new Map<string, number>();

  for (const cat of categories) {
    if (!isEligibleCategory(cat)) continue;
    const tree = buildCardTree(cards, cat.id);
    const rows = flattenVisibleCards(tree, EMPTY_COLLAPSED);
    for (const row of rows) {
      const title = normalizeTermTitle(row.card.title);
      if (!isEligibleTermTitle(title)) continue;
      const titleLower = title.toLowerCase();
      collected.push({
        cardId: row.card.id,
        categoryId: cat.id,
        categoryName: cat.name,
        title,
        titleLower,
      });
      titleCounts.set(titleLower, (titleCounts.get(titleLower) ?? 0) + 1);
    }
  }

  if (collected.length === 0) {
    return {
      size: 0,
      maxLength: 0,
      exactLengths: [],
      exactMap: new Map(),
      prefixMap: new Map(),
    };
  }

  const exactMap = new Map<string, IndexedTerm[]>();
  const prefixMap = new Map<string, IndexedTerm[]>();
  const prefixCardIds = new Map<string, Set<string>>();
  const lengthSet = new Set<number>();
  let maxLength = 0;

  for (const item of collected) {
    const hasDuplicateTitle = (titleCounts.get(item.titleLower) ?? 0) > 1;
    const indexed: IndexedTerm = {
      cardId: item.cardId,
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      title: item.title,
      titleLower: item.titleLower,
      displayLabel: hasDuplicateTitle
        ? termDuplicateLabel(item.title, item.categoryName)
        : item.title,
      hasDuplicateTitle,
    };

    const len = item.title.length;
    if (len > maxLength) maxLength = len;
    lengthSet.add(len);

    let exactBucket = exactMap.get(item.titleLower);
    if (!exactBucket) {
      exactBucket = [];
      exactMap.set(item.titleLower, exactBucket);
    }
    if (exactBucket.length < MAX_SUGGESTIONS) {
      exactBucket.push(indexed);
    }

    for (let p = MIN_CJK_TRIGGER_LENGTH; p < len; p += 1) {
      const prefix = item.title.slice(0, p);
      if (!meetsMinTriggerLength(prefix)) continue;
      const prefixLower = prefix.toLowerCase();
      let bucket = prefixMap.get(prefixLower);
      let seen = prefixCardIds.get(prefixLower);
      if (!bucket || !seen) {
        bucket = [];
        seen = new Set();
        prefixMap.set(prefixLower, bucket);
        prefixCardIds.set(prefixLower, seen);
      }
      if (bucket.length < MAX_SUGGESTIONS && !seen.has(item.cardId)) {
        seen.add(item.cardId);
        bucket.push(indexed);
      }
    }
  }

  const exactLengths = [...lengthSet].sort((a, b) => b - a);
  return {
    size: collected.length,
    maxLength,
    exactLengths,
    exactMap,
    prefixMap,
  };
}

export interface TermIndexCache {
  get(
    cards: readonly FileCard[],
    categoryOrder: string | null | undefined,
    categoriesMeta: string | null | undefined,
  ): TermAutocompleteIndex;
  getBuildCount(): number;
}

/** 僅在 cards／categoryOrder／categoriesMeta 參照或值變更時重建索引。 */
export function createTermIndexCache(): TermIndexCache {
  let lastCards: readonly FileCard[] | null = null;
  let lastOrder: string | null | undefined = undefined;
  let lastMeta: string | null | undefined = undefined;
  let cached: TermAutocompleteIndex | null = null;
  let buildCount = 0;

  return {
    get(cards, categoryOrder, categoriesMeta) {
      if (
        cached !== null &&
        lastCards === cards &&
        lastOrder === categoryOrder &&
        lastMeta === categoriesMeta
      ) {
        return cached;
      }
      const categories = resolveVisibleCategories({
        categoryOrder,
        categoriesMeta,
        cards,
      });
      cached = buildTermAutocompleteIndex(cards, categories);
      lastCards = cards;
      lastOrder = categoryOrder;
      lastMeta = categoriesMeta;
      buildCount += 1;
      return cached;
    },
    getBuildCount() {
      return buildCount;
    },
  };
}

interface SharedIndexEntry {
  readonly categoryOrder: string | null | undefined;
  readonly categoriesMeta: string | null | undefined;
  readonly index: TermAutocompleteIndex;
}

let sharedIndexCache = new WeakMap<readonly FileCard[], SharedIndexEntry>();
let sharedIndexBuildCount = 0;

/**
 * 跨元件掛載共用索引快取（WeakMap by cards 陣列身分）：
 * 切章造成 EditorPane／TermAutocompleteBar 重新掛載時，只要 cards 陣列與分類設定沒變就不重建。
 */
export function getSharedTermAutocompleteIndex(
  cards: readonly FileCard[],
  categoryOrder: string | null | undefined,
  categoriesMeta: string | null | undefined,
): TermAutocompleteIndex {
  if (cards.length === 0) return EMPTY_TERM_INDEX;
  const hit = sharedIndexCache.get(cards);
  if (
    hit &&
    hit.categoryOrder === categoryOrder &&
    hit.categoriesMeta === categoriesMeta
  ) {
    return hit.index;
  }
  const categories = resolveVisibleCategories({
    categoryOrder,
    categoriesMeta,
    cards,
  });
  const index = buildTermAutocompleteIndex(cards, categories);
  sharedIndexCache.set(cards, { categoryOrder, categoriesMeta, index });
  sharedIndexBuildCount += 1;
  return index;
}

export function getSharedTermIndexBuildCount(): number {
  return sharedIndexBuildCount;
}

export function resetSharedTermIndexCacheForTest(): void {
  sharedIndexCache = new WeakMap<readonly FileCard[], SharedIndexEntry>();
  sharedIndexBuildCount = 0;
}

export interface AutocompleteCardsSource {
  readonly cards: readonly FileCard[];
  readonly categoryOrder: string | null;
  readonly categoriesMeta: string;
}

/**
 * 取得自動補全使用的卡片陣列與分類設定，維持原陣列參照（打字不重包）：
 * - 已刪卡會從 project.cards 移除，不會像 readWritingCardsData 補回缺席的 DEMO_CARDS，
 *   因此內建範例書刪卡後也能立刻停止提示。
 */
export function readAutocompleteCardsSource(
  state: SampleState,
  projectId: string,
  project: DemoProject | null,
): AutocompleteCardsSource {
  let rawCards: readonly FileCard[];
  if (!project) {
    rawCards = EMPTY_CARDS;
  } else if (project.origin === 'file') {
    rawCards = project.cards ?? getProjectCards(state, projectId);
  } else if (project.cards !== undefined) {
    rawCards = project.cards;
  } else if (isBuiltinSampleBook(project)) {
    rawCards = DEMO_CARDS;
  } else {
    rawCards = getProjectCards(state, projectId);
  }
  const cards = rawCards.length === 0 ? EMPTY_CARDS : rawCards;

  const stored = getProjectCategorySettings(state, projectId);
  if (project?.origin === 'file' && !project.categoryOrderRaw && !project.categoriesMetaRaw) {
    if (stored.categoryOrder || stored.categoriesMeta !== '{}') {
      return {
        cards,
        categoryOrder: stored.categoryOrder,
        categoriesMeta: stored.categoriesMeta,
      };
    }
    return {
      cards,
      categoryOrder: DEFAULT_PROJECT_CATEGORY_ORDER_RAW,
      categoriesMeta: '{}',
    };
  }

  return {
    cards,
    categoryOrder:
      project?.categoryOrderRaw !== undefined ? project.categoryOrderRaw : stored.categoryOrder,
    categoriesMeta:
      project?.categoriesMetaRaw !== undefined ? project.categoriesMetaRaw : stored.categoriesMeta,
  };
}

function hasValidAsciiBoundaries(
  win: string,
  start: number,
  end: number,
  checkTrailing: boolean,
): boolean {
  const first = win[start];
  if (first && ASCII_ALNUM_CHAR_REGEX.test(first)) {
    if (start > 0) {
      const prev = win[start - 1]!;
      if (ASCII_ALNUM_CHAR_REGEX.test(prev)) return false;
    }
  }
  if (checkTrailing) {
    const last = win[end - 1];
    if (last && ASCII_ALNUM_CHAR_REGEX.test(last)) {
      if (end < win.length) {
        const next = win[end]!;
        if (ASCII_ALNUM_CHAR_REGEX.test(next)) return false;
      }
    }
  }
  return true;
}

/**
 * 依目前選取／游標位置在局部視窗比對專有名詞：
 * - 單次最多只從 text 讀取 2 * index.maxLength（≤ 24）個字元。
 * - 先檢查涵蓋游標（剛打完或在詞內／詞尾）的完整詞 → 「看這張卡」；
 *   再檢查游標前的前綴 → 「補全候選」；
 *   最後檢查游標恰好停在完整詞開頭 → 「看這張卡」。
 */
export function matchTermAtSelection(
  index: TermAutocompleteIndex,
  text: TextSliceReader,
  selectionStart: number,
  selectionEnd: number,
): AutocompleteMatch {
  if (index.size === 0 || index.maxLength === 0) return EMPTY_AUTOCOMPLETE_MATCH;

  const textLen = text.length;
  const start = Math.max(0, Math.min(selectionStart, textLen));
  const end = Math.max(start, Math.min(selectionEnd, textLen));

  if (end > start) {
    const selLen = end - start;
    if (selLen < MIN_CJK_TRIGGER_LENGTH || selLen > index.maxLength) {
      return EMPTY_AUTOCOMPLETE_MATCH;
    }
    const sel = text.slice(start, end);
    if (!meetsMinTriggerLength(sel)) return EMPTY_AUTOCOMPLETE_MATCH;
    const exact = index.exactMap.get(sel.toLowerCase());
    if (!exact || exact.length === 0) return EMPTY_AUTOCOMPLETE_MATCH;
    return { kind: 'view', matchedText: sel, cards: exact };
  }

  const caret = start;
  const beforeStart = Math.max(0, caret - index.maxLength);
  const afterEnd = Math.min(textLen, caret + index.maxLength);
  if (afterEnd <= beforeStart) return EMPTY_AUTOCOMPLETE_MATCH;

  const win = text.slice(beforeStart, afterEnd);
  const localCaret = caret - beforeStart;

  // 1. 游標停在完整詞內或剛打完完整詞的尾端（s < localCaret <= e）
  for (const len of index.exactLengths) {
    const minStart = Math.max(0, localCaret - len);
    const maxStart = Math.min(localCaret - 1, win.length - len);
    for (let s = minStart; s <= maxStart; s += 1) {
      const e = s + len;
      if (e < localCaret) continue;
      const sub = win.slice(s, e);
      const exact = index.exactMap.get(sub.toLowerCase());
      if (!exact || exact.length === 0) continue;
      if (!hasValidAsciiBoundaries(win, s, e, true)) continue;
      return { kind: 'view', matchedText: sub, cards: exact };
    }
  }

  // 2. 游標前剛輸入卡片標題開頭前綴（優先取最長前綴）
  const maxPrefixLen = Math.min(localCaret, index.maxLength - 1);
  for (let len = maxPrefixLen; len >= MIN_CJK_TRIGGER_LENGTH; len -= 1) {
    const s = localCaret - len;
    const sub = win.slice(s, localCaret);
    if (!meetsMinTriggerLength(sub)) continue;
    const candidates = index.prefixMap.get(sub.toLowerCase());
    if (!candidates || candidates.length === 0) continue;
    if (!hasValidAsciiBoundaries(win, s, localCaret, false)) continue;
    return {
      kind: 'complete',
      matchedLength: len,
      matchedPrefix: sub,
      candidates,
    };
  }

  // 3. 游標恰好停在完整詞開頭（s === localCaret < e）
  for (const len of index.exactLengths) {
    if (localCaret + len > win.length) continue;
    const sub = win.slice(localCaret, localCaret + len);
    const exact = index.exactMap.get(sub.toLowerCase());
    if (!exact || exact.length === 0) continue;
    if (!hasValidAsciiBoundaries(win, localCaret, localCaret + len, true)) continue;
    return { kind: 'view', matchedText: sub, cards: exact };
  }

  return EMPTY_AUTOCOMPLETE_MATCH;
}

function sameTermList(a: readonly IndexedTerm[], b: readonly IndexedTerm[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.cardId !== y.cardId ||
      x.categoryId !== y.categoryId ||
      x.title !== y.title ||
      x.displayLabel !== y.displayLabel
    ) {
      return false;
    }
  }
  return true;
}

/** 比較兩次比對結果是否實質相同；相同時外部 store 不通知元件重畫。 */
export function sameAutocompleteMatch(a: AutocompleteMatch, b: AutocompleteMatch): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'none') return true;
  if (a.kind === 'complete' && b.kind === 'complete') {
    return (
      a.matchedLength === b.matchedLength &&
      a.matchedPrefix === b.matchedPrefix &&
      sameTermList(a.candidates, b.candidates)
    );
  }
  if (a.kind === 'view' && b.kind === 'view') {
    return a.matchedText === b.matchedText && sameTermList(a.cards, b.cards);
  }
  return false;
}
