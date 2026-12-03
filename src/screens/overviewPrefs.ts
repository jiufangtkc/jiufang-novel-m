/**
 * WO-149：俯瞰模式的偏好，只存本機（獨立 localStorage key，不進稿子檔、不動 navMemory 與目錄 `expanded`）。
 * 三項：章＋幕或只看章、俯瞰專用的卷收合、捲動錨點章 id。讀寫都包 try/catch，壞值回預設。
 */
export type OverviewView = 'full' | 'chapters';

export interface OverviewPrefs {
  readonly view: OverviewView;
  /** 在俯瞰裡被收合的卷 id。 */
  readonly collapsed: readonly string[];
  /** 目前最上面那一章的 id（不存像素值）。 */
  readonly anchor: string | null;
}

export const OVERVIEW_PREFS_VERSION = 1;

export function overviewPrefsKey(projectId: string): string {
  return `jiufang-novel-m.overview.v1:${projectId}`;
}

export function defaultOverviewPrefs(): OverviewPrefs {
  return { view: 'full', collapsed: [], anchor: null };
}

export function parseOverviewPrefs(raw: string | null | undefined): OverviewPrefs {
  const fallback = defaultOverviewPrefs();
  if (!raw) return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;
    const record = value as Record<string, unknown>;
    if (record.v !== OVERVIEW_PREFS_VERSION) return fallback;
    const view: OverviewView = record.view === 'chapters' ? 'chapters' : 'full';
    const collapsed = Array.isArray(record.collapsed)
      ? record.collapsed.filter((id): id is string => typeof id === 'string')
      : [];
    const anchor = typeof record.anchor === 'string' && record.anchor !== '' ? record.anchor : null;
    return { view, collapsed, anchor };
  } catch {
    return fallback;
  }
}

type ReadStore = Pick<Storage, 'getItem'>;
type WriteStore = Pick<Storage, 'setItem'>;

export function loadOverviewPrefs(store: ReadStore | null | undefined, projectId: string): OverviewPrefs {
  try {
    return parseOverviewPrefs(store?.getItem(overviewPrefsKey(projectId)));
  } catch {
    return defaultOverviewPrefs();
  }
}

export function saveOverviewPrefs(store: WriteStore | null | undefined, projectId: string, prefs: OverviewPrefs): void {
  try {
    store?.setItem(
      overviewPrefsKey(projectId),
      JSON.stringify({ v: OVERVIEW_PREFS_VERSION, view: prefs.view, collapsed: [...prefs.collapsed], anchor: prefs.anchor }),
    );
  } catch {
    // 儲存空間不能用時，只是少了記憶，不影響使用。
  }
}

/** 沒有 window 或讀取被擋時回 null。 */
export function localStoreOrNull(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** 收合或展開一個卷，回傳新的偏好（不改原物件）。 */
export function toggleCollapsed(prefs: OverviewPrefs, volumeId: string): OverviewPrefs {
  const has = prefs.collapsed.includes(volumeId);
  return { ...prefs, collapsed: has ? prefs.collapsed.filter((id) => id !== volumeId) : [...prefs.collapsed, volumeId] };
}
