/**
 * 介面字級（WO-183）。只縮放選單、按鈕、目錄、分頁列、設定頁等介面文字。
 * 存在這個瀏覽器，不寫進 .db，也不碰正文字級或稿子內容。
 */

export const UI_FONT_SCALE_STORAGE_KEY = 'jiufang-novel-m.ui-font-scale.v1';

export const UI_FONT_SCALE_STEPS = [90, 100, 110, 120, 130, 140, 150, 175, 200] as const;

export type UiFontScale = (typeof UI_FONT_SCALE_STEPS)[number];

export const UI_FONT_SCALE_DEFAULT: UiFontScale = 100;

const DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

export function isUiFontScale(value: number): value is UiFontScale {
  return (UI_FONT_SCALE_STEPS as readonly number[]).includes(value);
}

/** 只接受整數百分比，而且要在九個檔位裡。其他都當作沒存過。 */
export function parseUiFontScale(raw: string | null): UiFontScale | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return isUiFontScale(value) ? value : null;
}

export function readUiFontScale(store: { getItem(key: string): string | null }): UiFontScale {
  return parseUiFontScale(store.getItem(UI_FONT_SCALE_STORAGE_KEY)) ?? UI_FONT_SCALE_DEFAULT;
}

/** 只寫介面字級。不寫正文字級，也不碰稿子。 */
export function commitUiFontScale(
  store: { setItem(key: string, value: string): void },
  scale: number,
): void {
  if (!isUiFontScale(scale)) return;
  store.setItem(UI_FONT_SCALE_STORAGE_KEY, String(scale));
}

export function stepUiFontScale(current: number, direction: 1 | -1): UiFontScale {
  const index = isUiFontScale(current)
    ? UI_FONT_SCALE_STEPS.indexOf(current)
    : UI_FONT_SCALE_STEPS.indexOf(UI_FONT_SCALE_DEFAULT);
  const next = index + direction;
  if (next < 0 || next >= UI_FONT_SCALE_STEPS.length) {
    return UI_FONT_SCALE_STEPS[index] ?? UI_FONT_SCALE_DEFAULT;
  }
  return UI_FONT_SCALE_STEPS[next] ?? UI_FONT_SCALE_DEFAULT;
}

/** 方向鍵：上、右加一檔，下、左減一檔。已經到頭就不動。 */
export function uiFontScaleAfterArrow(current: number, key: string): UiFontScale | null {
  if (key !== 'ArrowUp' && key !== 'ArrowRight' && key !== 'ArrowDown' && key !== 'ArrowLeft') {
    return null;
  }
  const direction = key === 'ArrowUp' || key === 'ArrowRight' ? 1 : -1;
  const next = stepUiFontScale(current, direction);
  const normalized = isUiFontScale(current) ? current : UI_FONT_SCALE_DEFAULT;
  return next === normalized ? null : next;
}

export function uiFontScaleLabel(scale: number): string {
  const value = isUiFontScale(scale) ? scale : UI_FONT_SCALE_DEFAULT;
  if (value === 100) return '100%（標準）';
  return `${value}%`;
}

function readUnderHundred(value: number): string {
  if (value <= 0) return DIGITS[0];
  if (value < 10) return DIGITS[value] ?? String(value);
  if (value === 10) return '十';
  if (value < 20) return `十${DIGITS[value % 10] ?? ''}`;
  const tens = Math.floor(value / 10);
  const ones = value % 10;
  return `${DIGITS[tens] ?? ''}十${ones ? DIGITS[ones] ?? '' : ''}`;
}

/** 一百多的餘數：110 念「一百一十」，不是「一百十」。 */
function readAfterHundred(value: number): string {
  if (value < 10) return `零${DIGITS[value] ?? ''}`;
  if (value < 20) return `一十${value === 10 ? '' : DIGITS[value % 10] ?? ''}`;
  return readUnderHundred(value);
}

export function readUiFontPercent(scale: number): string {
  const value = isUiFontScale(scale) ? scale : UI_FONT_SCALE_DEFAULT;
  if (value === 100) return '百分之一百';
  if (value === 200) return '百分之二百';
  if (value < 100) return `百分之${readUnderHundred(value)}`;
  return `百分之一百${readAfterHundred(value - 100)}`;
}

/** 朗讀整句。100% 多念「標準大小」。 */
export function uiFontScaleAria(scale: number): string {
  const value = isUiFontScale(scale) ? scale : UI_FONT_SCALE_DEFAULT;
  const percent = readUiFontPercent(value);
  if (value === 100) {
    return `介面字級，目前是${percent}，標準大小，上下滑動可以調整`;
  }
  return `介面字級，目前是${percent}，上下滑動可以調整`;
}

export function applyUiFontScale(scale: number): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!root?.style?.setProperty) return;
  const value = isUiFontScale(scale) ? scale : UI_FONT_SCALE_DEFAULT;
  root.style.setProperty('--ui-font-scale', String(value));
}
