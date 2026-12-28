/**
 * WO-182：資料集卡片清單排序模式與本機最近修改時間記憶。
 *
 * - 每本書獨立存於 localStorage，鍵名為 `jiufang-novel-m.card-list-prefs.v1:<bookId>`。
 * - 不寫入 .db，不影響資料庫結構與電腦版相容性。
 * - 遇到壞 JSON、欄位型別不符或 localStorage 不可用時安全退回預設值與記憶體快取。
 */
import { isCardSortMode, type CardSortMode } from '../domain/cardListView';

export const CARD_LIST_PREFS_VERSION = 1;
export const CARD_LIST_PREFS_PREFIX = 'jiufang-novel-m.card-list-prefs.v1:';

export interface CardListPrefs {
  version: typeof CARD_LIST_PREFS_VERSION;
  sortMode: CardSortMode;
  modifiedAt: Record<string, number>;
}

export interface CardListPrefsStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const prefsCache = new Map<string, CardListPrefs>();

export function emptyCardListPrefs(): CardListPrefs {
  return {
    version: CARD_LIST_PREFS_VERSION,
    sortMode: 'default',
    modifiedAt: {},
  };
}

export function cardListPrefsKey(bookId: string): string {
  return `${CARD_LIST_PREFS_PREFIX}${bookId}`;
}

function browserStore(): CardListPrefsStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function resolveStore(store: CardListPrefsStore | null | undefined): CardListPrefsStore | null {
  return store === undefined ? browserStore() : store;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clonePrefs(prefs: CardListPrefs): CardListPrefs {
  return {
    version: CARD_LIST_PREFS_VERSION,
    sortMode: prefs.sortMode,
    modifiedAt: { ...prefs.modifiedAt },
  };
}

function parseCardListPrefs(raw: string | null): CardListPrefs {
  if (!raw) return emptyCardListPrefs();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyCardListPrefs();
  }
  if (!isObject(parsed) || parsed.version !== CARD_LIST_PREFS_VERSION) {
    return emptyCardListPrefs();
  }
  const sortMode: CardSortMode = isCardSortMode(parsed.sortMode) ? parsed.sortMode : 'default';
  const modifiedAt: Record<string, number> = {};
  if (isObject(parsed.modifiedAt)) {
    for (const [cardId, timestamp] of Object.entries(parsed.modifiedAt)) {
      if (cardId && typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0) {
        modifiedAt[cardId] = timestamp;
      }
    }
  }
  return {
    version: CARD_LIST_PREFS_VERSION,
    sortMode,
    modifiedAt,
  };
}

function persistPrefs(
  bookId: string,
  prefs: CardListPrefs,
  store?: CardListPrefsStore | null,
): void {
  const next = clonePrefs(prefs);
  prefsCache.set(bookId, next);
  const target = resolveStore(store);
  if (!target) return;
  try {
    target.setItem(cardListPrefsKey(bookId), JSON.stringify(next));
  } catch {
    // 寫入失敗時仍保留記憶體快取
  }
}

/** 讀取指定書籍的卡片清單排序模式與本機修改時間紀錄。 */
export function readCardListPrefs(
  bookId: string,
  store?: CardListPrefsStore | null,
): CardListPrefs {
  if (!bookId) return emptyCardListPrefs();
  const cached = prefsCache.get(bookId);
  if (cached) return clonePrefs(cached);
  const target = resolveStore(store);
  let raw: string | null = null;
  if (target) {
    try {
      raw = target.getItem(cardListPrefsKey(bookId));
    } catch {
      raw = null;
    }
  }
  const parsed = parseCardListPrefs(raw);
  prefsCache.set(bookId, parsed);
  return clonePrefs(parsed);
}

/** 更新並記住指定書籍的卡片排序模式。 */
export function writeCardSortMode(
  bookId: string,
  sortMode: CardSortMode,
  store?: CardListPrefsStore | null,
): CardListPrefs {
  if (!bookId) return emptyCardListPrefs();
  const current = readCardListPrefs(bookId, store);
  const next: CardListPrefs = {
    ...current,
    sortMode: isCardSortMode(sortMode) ? sortMode : 'default',
  };
  persistPrefs(bookId, next, store);
  return clonePrefs(next);
}

/**
 * 記錄某張卡片在本機的最近修改時間。
 * 未指定 nowMs 時，若目前最大值大於或等於 Date.now()，會自動 +1 確保連續操作不會平手。
 */
export function touchCardModified(
  bookId: string,
  cardId: string,
  nowMs?: number,
  store?: CardListPrefsStore | null,
): CardListPrefs {
  if (!bookId || !cardId) return emptyCardListPrefs();
  const current = readCardListPrefs(bookId, store);
  let timestamp: number;
  if (typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0) {
    timestamp = nowMs;
  } else {
    let maxExisting = 0;
    for (const value of Object.values(current.modifiedAt)) {
      if (value > maxExisting) maxExisting = value;
    }
    timestamp = Math.max(Date.now(), maxExisting + 1);
  }
  const next: CardListPrefs = {
    ...current,
    modifiedAt: {
      ...current.modifiedAt,
      [cardId]: timestamp,
    },
  };
  persistPrefs(bookId, next, store);
  return clonePrefs(next);
}

/** 測試用：清除記憶體快取。 */
export function resetCardListPrefsCache(): void {
  prefsCache.clear();
}
