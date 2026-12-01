/**
 * WO-146（暫定，待九方審）：寫作頁「專有名詞自動補全」提示列畫面用字。
 * 元件與測試只引用這裡的常數，不在別處硬寫字串。
 */

/** 提示列整條的無障礙名稱。 */
export const TERM_AUTOCOMPLETE_BAR_ARIA = '專有名詞提示';

/** 同名卡片區分分類時使用的連接符號。 */
export const TERM_DUPLICATE_SEP = '・';

/** 同名卡片顯示文字：名稱・分類名。 */
export function termDuplicateLabel(title: string, categoryName: string): string {
  return `${title}${TERM_DUPLICATE_SEP}${categoryName}`;
}

/** 游標停在完整卡片名稱上時按鈕顯示文字。 */
export function termViewLabel(displayLabel: string): string {
  return `看這張卡：${displayLabel}`;
}

/** 讀螢幕報讀說明：補上完整名稱。 */
export function termCompleteAria(displayLabel: string): string {
  return `補上「${displayLabel}」`;
}

/** 讀螢幕報讀說明：打開這張資料卡。 */
export function termViewAria(displayLabel: string): string {
  return `打開「${displayLabel}」這張卡`;
}
