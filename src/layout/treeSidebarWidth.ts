/**
 * WO-184：寬版目錄側欄的自訂寬度。只存在這個瀏覽器，不寫進書稿、專案或 .db。
 *
 * - 儲存的是使用者想要的寬度（偏好）；畫面用的是偏好夾進「目前放得下的範圍」後的值。
 *   視窗變窄只改畫面值，不改偏好，變寬後自然恢復。
 * - 最小 200、最大 480；最大值再扣掉導覽欄、右側卡片欄與正文最少 20 字的空間。
 */
import {
  bodyCharAdvance,
  WIDE_EDITOR_PADDING_TOTAL,
  WIDE_NAV_RAIL_WIDTH,
  WIDE_SIDE_PANEL_OUTER,
} from './widePanels';

export const TREE_WIDTH_STORAGE_KEY = 'jiufang-novel-m.tree-sidebar-width.v1';
export const TREE_WIDTH_DEFAULT = WIDE_SIDE_PANEL_OUTER;
export const TREE_WIDTH_MIN = 200;
export const TREE_WIDTH_MAX = 480;
/** 目錄拉寬後，正文每行至少要保住的字數（左右內距另計）。 */
export const TREE_RESIZE_BODY_CHARS = 20;
/** 寬版編輯卡片時右欄的寬度（writingCardEdit.css 的 .write-aside.is-card-editing） */
export const WIDE_CARD_EDITING_PANEL_OUTER = 360;

export interface TreeWidthRoom {
  viewportWidth: number;
  /** 右側卡片欄實際占掉的寬度；沒開或浮在正文上給 0。 */
  rightPanelWidth: number;
  scalePercent: number;
  /** 尚未選章時沒有正文要保住。 */
  hasBody: boolean;
}

/** 目前放得下的目錄最大寬度。最小不低於 TREE_WIDTH_MIN，所以目錄不會因此消失。 */
export function maxTreeWidth(room: TreeWidthRoom): number {
  const body = room.hasBody
    ? TREE_RESIZE_BODY_CHARS * bodyCharAdvance(room.scalePercent) + WIDE_EDITOR_PADDING_TOTAL
    : 0;
  const available = room.viewportWidth - WIDE_NAV_RAIL_WIDTH - room.rightPanelWidth - body;
  return Math.floor(Math.min(TREE_WIDTH_MAX, Math.max(TREE_WIDTH_MIN, available)));
}

export function clampTreeWidth(width: number, max: number): number {
  return Math.round(Math.min(max, Math.max(TREE_WIDTH_MIN, width)));
}

/** 只接受範圍內的整數字串，其他當作沒存過。 */
export function parseTreeWidth(raw: string | null): number | null {
  if (raw == null || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= TREE_WIDTH_MIN && value <= TREE_WIDTH_MAX ? value : null;
}

/** 讀本機偏好。讀不到就用預設。 */
export function loadTreeWidth(store?: { getItem(key: string): string | null }): number {
  try {
    // 有些瀏覽器連取用 localStorage 本身都會丟錯，所以放在 try 裡。
    const target = store ?? localStorage;
    return parseTreeWidth(target.getItem(TREE_WIDTH_STORAGE_KEY)) ?? TREE_WIDTH_DEFAULT;
  } catch {
    return TREE_WIDTH_DEFAULT;
  }
}

/** 寫入偏好。寫不進去（例如私人瀏覽）就只在這一頁生效。 */
export function saveTreeWidth(width: number, store?: { setItem(key: string, value: string): void }): void {
  try {
    (store ?? localStorage).setItem(TREE_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // 這一頁的寬度仍照常使用。
  }
}
