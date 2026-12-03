/**
 * WO-149 追加 1：「從俯瞰點事件，到時間軸直接打開那個事件」的純邏輯（不碰 DOM、不碰 React）。
 *
 * 做法：俯瞰用 `navigate(path, { state: { openEventId } })` 導去時間軸；
 * 時間軸掛載後讀一次 location.state、用 handleOpenCard 打開，並把 state 清掉（只消費一次）。
 * 不新增網址參數、不動 navMemory。
 */

export const OPEN_EVENT_STATE_KEY = 'openEventId';

export interface TimelineOpenTarget {
  readonly path: string;
  readonly state: { readonly openEventId: string };
}

/** 點俯瞰裡的事件：要導去哪、帶什麼 state。 */
export function timelineOpenTarget(projectId: string, eventId: string): TimelineOpenTarget {
  return { path: `/p/${projectId}/cards/timeline`, state: { openEventId: eventId } };
}

/** 從 location.state 讀出要打開的事件 id；沒有或格式不對回 null。 */
export function readOpenEventId(state: unknown): string | null {
  if (typeof state !== 'object' || state === null) return null;
  const value = (state as Record<string, unknown>)[OPEN_EVENT_STATE_KEY];
  return typeof value === 'string' && value !== '' ? value : null;
}

export interface OpenEventResolution {
  /** 要預選（打開）的事件 id；找不到事件或沒有請求時為 null。 */
  readonly openId: string | null;
  /** state 裡有請求，需要清掉（不論事件找不到與否都清，免得重新整理又重選）。 */
  readonly consume: boolean;
}

/** 時間軸端：給定 location.state 與目前卡片 id 清單，決定要打開哪張。 */
export function resolveOpenEvent(state: unknown, cardIds: Iterable<string>): OpenEventResolution {
  const requested = readOpenEventId(state);
  if (requested === null) return { openId: null, consume: false };
  for (const id of cardIds) {
    if (id === requested) return { openId: requested, consume: true };
  }
  return { openId: null, consume: true };
}

export interface ScrollPlanInput {
  /** 等著要捲到的事件 id；沒有就是 null。 */
  readonly pendingId: string | null;
  /** 目前打開的事件 id；沒有打開為 null。 */
  readonly selectedCardId: string | null;
  /** 事件列表此刻是否在畫面上（wide 並排、或沒有打開詳情）。 */
  readonly listVisible: boolean;
  /** 畫面上是否找得到該事件列。 */
  readonly rowFound: boolean;
  /** 目標事件是否還存在於卡片清單。 */
  readonly cardExists: boolean;
}

export interface ScrollPlan {
  readonly action: 'scroll' | 'wait' | 'clear';
  /** 執行後是否要把等待中的目標清掉。 */
  readonly clearPending: boolean;
}

/**
 * WO-149 追加 1 再修：何時捲、何時等、何時清。
 * - 目標已不存在、或詳情開著的是別的事件 → clear（不殘留）。
 * - 列表不在畫面（medium／compact 全頁詳情）或找不到列 → wait（保留目標）。
 * - 列表在、找得到列 → scroll，並清掉目標（只捲一次）。
 */
export function planScroll(input: ScrollPlanInput): ScrollPlan {
  const { pendingId, selectedCardId, listVisible, rowFound, cardExists } = input;
  if (pendingId === null) return { action: 'wait', clearPending: false };
  if (!cardExists) return { action: 'clear', clearPending: true };
  if (selectedCardId !== null && selectedCardId !== pendingId) {
    return { action: 'clear', clearPending: true };
  }
  if (!listVisible || !rowFound) return { action: 'wait', clearPending: false };
  return { action: 'scroll', clearPending: true };
}

/** 事件區塊的點擊：點在任何按鈕內由按鈕自己處理，其餘地方才開面板。 */
export function clickOpensPanel(target: { closest(selector: string): unknown } | null): boolean {
  if (target === null) return true;
  return target.closest('button') === null;
}
