/**
 * WO-148 大綱模式用字（暫定，九方 2026-12-02 核准白話工單「暫定畫面用字」）。
 * 用字集中在這裡，並由 outlineCopy.wo148.test.ts 鎖死。
 */
import { OUTLINE_SUMMARY_LIMIT } from '../domain/chapterOutline';
import { formatInteger } from '../domain/formatNumber';

/** 目錄上方分頁（順序：目錄、大綱、搜尋）。 */
export const OUTLINE_TAB = '大綱';
/** 大綱區塊朗讀名稱。 */
export const OUTLINE_REGION_ARIA = '大綱';
/** 沒摘要、沒正文。 */
export const OUTLINE_EMPTY_SUMMARY = '還沒寫摘要';
/** 開始寫摘要的入口。 */
export const OUTLINE_WRITE_SUMMARY = '寫摘要';
/** 摘要已滿。 */
export const OUTLINE_SUMMARY_FULL = `摘要最多 ${OUTLINE_SUMMARY_LIMIT} 字`;
/** 大綱分頁底部入口（切回目錄並進入整理模式）。 */
export const OUTLINE_ORGANIZE = '整理目錄';
/** 完全沒有章時的說明。 */
export const OUTLINE_NO_CHAPTERS = '這份稿子還沒有章。切到「目錄」新增一章，就能在這裡俯瞰全書。';
/** 朗讀：開頭預覽的前綴（只給螢幕閱讀器，畫面上看不到）。 */
export const OUTLINE_PREVIEW_SR = '開頭預覽：';
/** 朗讀：自寫摘要的前綴。 */
export const OUTLINE_OWN_SR = '摘要：';

/** 朗讀：打開「第〇章」接著寫。 */
export function outlineOpenAria(title: string): string {
  return `打開「${title}」接著寫`;
}

/** 朗讀：編輯「第〇章」的摘要。 */
export function outlineEditAria(title: string): string {
  return `編輯「${title}」的摘要`;
}

/** 朗讀：卷收合／展開。 */
export function outlineToggleAria(title: string, expanded: boolean): string {
  return expanded ? `收合${title}` : `展開${title}`;
}

/** 字數標示。 */
export function outlineWords(count: number): string {
  return `${formatInteger(count)} 字`;
}
