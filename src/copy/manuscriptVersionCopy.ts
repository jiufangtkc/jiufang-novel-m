import { formatInteger } from '../domain/formatNumber';

/**
 * WO-140 稿子版本第一版：全部新增介面用字（暫定，待九方審）。
 * 一律使用臺灣繁體中文、臺灣用詞，不使用簡體字、「您」、「這台＋裝置」或「彈窗」。
 */

// ---- 第 7.1 節：白話工單明列之 19 項暫定用字（逐字照用，暫定，待九方審） ----
export const VERSION_MENU_OPEN = '我自己留的版本';
export const VERSION_SHEET_TITLE = '我自己留的版本';
export const VERSION_EMPTY_HINT =
  '這一章還沒有自己留的版本。App 自動留的舊版，在目錄長按這一章就找得到。';
export const VERSION_SAVE_BUTTON = '儲存新版本';
export const VERSION_NOTE_HINT = '請寫一句備註（可留白）。';
export const VERSION_NOTE_PLACEHOLDER = '例如「改稿前」';
/** WO-167：存新版本那一欄（「留一版」打開時游標停在這裡）的淡色提示。修改舊版備註那一欄仍用上面的舊句（九方 2026-12-11 13:13 定）。 */
export const VERSION_SAVE_NOTE_PLACEHOLDER = '例如：交給編輯前、改結局前';
export const VERSION_SAVED_TOAST = '版本已儲存';
export const VERSION_DUPLICATE_HINT = '內容與最新版本相同。';
export const VERSION_PREVIEW_BUTTON = '預覽';
export const VERSION_PREVIEW_READONLY_HINT = '這一版只能看，點「用這一版」換上。';
export const VERSION_RESTORE_BUTTON = '用這一版';
export const VERSION_RESTORE_CONFIRM_BODY =
  '要把這一章換成這份舊版嗎？現版本會先自動另存，可用來復原。';
export const VERSION_AUTO_SAVE_NOTE = '回到舊版前自動保存';
export const VERSION_RESTORED_NOTICE_TITLE = '已換成舊版';
export const VERSION_UNDO_BUTTON = '復原';
export const VERSION_UNDONE_TOAST = '已復原到用舊版之前的樣子';
export const VERSION_UNDO_WARNING =
  '按「復原」會回到用舊版之前，連之後在這章新打的字也會一起還原。';
export const VERSION_EVICTED_HINT =
  '這一章的版本已滿 20 份，已自動清除最舊版本。';
export const VERSION_FULL_LOCKED_HINT =
  '這一章的版本已滿 20 份，而且都有備註。請先丟掉不需要的，再存新的。';
export const VERSION_DISCARD_CONFIRM_TITLE = '要丟掉這一版嗎？';
export const VERSION_DISCARD_CONFIRM_HINT = '丟掉後 10 秒內可以按「復原」。';

// ---- 第 7.2 節：補充介面操作、朗讀與保護狀態用字（暫定，待九方審） ----
export function versionMenuBadge(count: number): string {
  return `${formatInteger(count)} 份`;
}

export function versionWordsLabel(words: number): string {
  return `${formatInteger(words)} 字`;
}

export function versionUsageSummary(count: number): string {
  return `這一章已存 ${formatInteger(count)}／20 份`;
}

export const VERSION_CLOSE_LABEL = '關閉';
export const VERSION_CLOSE_ARIA = '關閉我自己留的版本';
export const VERSION_BACK_LABEL = '返回';
export const VERSION_CANCEL_LABEL = '取消';
export const VERSION_PREVIEW_CONTENT_ARIA = '舊版全文';
export const VERSION_EDIT_NOTE_LABEL = '備註（可空白）';
export const VERSION_EDIT_NOTE_SAVE = '記下備註';
export const VERSION_EDIT_NOTE_SAVED_HINT = '已更新備註';
export const VERSION_DISCARD_BUTTON = '丟掉';
export const VERSION_DISCARDED_BAR = '已丟掉這一版';
export const VERSION_DISCARD_UNDONE_HINT = '已放回版本清單';
export const VERSION_RESTORE_CONFIRM_TITLE = '要換成這一版嗎？';
export const VERSION_RESTORE_OVER_LIMIT_TOAST =
  '已換成舊版；這一章原本 20 份都有備註，已暫時多留一份自動保存，請抽空整理。';
export const VERSION_AUTO_SAVE_FAIL_TOAST = '現版本沒有另存成功，先不換。';
export const VERSION_SAVE_COMPOSING_TOAST = '先把正在輸入的字打完，再儲存新版本。';
export const VERSION_RESTORE_COMPOSING_TOAST = '先把正在輸入的字打完，再換成舊版。';
export const VERSION_UNDO_COMPOSING_TOAST = '先把正在輸入的字打完，再復原。';
export const VERSION_NOTICE_CLOSE_ARIA = '關閉版本提示';
export const VERSION_NEWER_REVISION_HINT =
  '這份稿子的版本資料來自較新版本，目前先原樣保留，請更新後再查看與管理。';
export const VERSION_CORRUPT_HINT =
  '這份稿子的版本資料有損壞，正文不受影響，目前無法修改版本。';

// ---- 補充防呆與狀態提示（暫定，待九方審） ----
export const VERSION_READONLY_TOAST = '這份稿子的版本資料目前無法修改。';
export const VERSION_RESTORE_STALE_TOAST = '章節或內容剛有變動，請再看一次「我自己留的版本」。';
export const VERSION_RESTORE_NO_TARGET_TOAST = '找不到這一章或這個版本，先不換。';
export const VERSION_UNDO_INVALID_TOAST = '那一章已經不在，沒辦法復原了。';
export const VERSION_OVER_LIMIT_HINT =
  '這一章目前已超過 20 份（暫留了一則自動保存），請丟掉不需要的舊版。';
export const VERSION_SAVE_STASH_FAIL_HINT =
  '這一版還沒存進本機暫存，請再試一次。';
export const VERSION_RESTORE_BLOCKED_FULL_HINT =
  '這一章的版本已超過 20 份，而且都有備註，沒辦法再自動保存，先不換。請先整理並丟掉不需要的舊版。';

// ---- WO-141 新舊版比較（暫定，待九方審） ----
export const VERSION_COMPARE_BUTTON = '比較';
export const VERSION_COMPARE_TITLE = '新舊版比較';
export const VERSION_COMPARE_COMPOSING_TOAST = '先把正在輸入的字打完，再比較。';
export const VERSION_COMPARE_READONLY_HINT =
  '這一頁只能看，不會改到稿子；想換回舊版請返回點「預覽」再按「用這一版」。';
export const VERSION_COMPARE_CURRENT_LABEL = '現在這一章';
export const VERSION_COMPARE_CONTENT_ARIA = '新舊版比較內容';
export const VERSION_COMPARE_LEGEND_REMOVED = '刪掉的字';
export const VERSION_COMPARE_LEGEND_ADDED = '新加的字';
export const VERSION_COMPARE_NO_DIFF_HINT = '這一版和現在這一章的內容完全相同，沒有差異。';

export function versionCompareSummary(
  addedWords: number,
  removedWords = 0,
  changedParagraphs = 0,
): string {
  return `比這一版多了 ${formatInteger(addedWords)} 字、少了 ${formatInteger(removedWords)} 字，改了 ${formatInteger(changedParagraphs)} 段`;
}

export function versionCompareCollapsedLabel(count: number): string {
  return `中間 ${formatInteger(count)} 段沒改，點一下展開`;
}

export function versionCompareButtonAria(timeLabel: string | number): string {
  return `比較 ${String(timeLabel)} 的版本與現在這一章`;
}

// ---- WO-150 全書版本總量上限（九方 2026-12-03 核准照建議；用字照白話版表格） ----
export function bookVersionUsageSummary(count: number, words: number): string {
  return `全書版本 ${formatInteger(count)}／200 份，合計約 ${formatInteger(words)} 字`;
}

export const VERSION_BOOK_NEAR_HINT = '全書版本快滿了，建議先整理沒有備註的舊版。';
export const VERSION_BOOK_NEAR_DISMISS = '先不用提醒';
export const VERSION_BOOK_OVER_LIMIT_HINT =
  '全書版本已超過上限，不會自動刪除；再存新版本時會先問你要清掉哪些。';
export const VERSION_BOOK_CONFIRM_TITLE = '要清掉最舊的版本嗎？';
export const VERSION_BOOK_CONFIRM_BODY =
  '再存這一份會超過全書版本上限，將清掉最舊、而且沒寫備註的版本。要繼續嗎？';
export const VERSION_BOOK_CONFIRM_LIST_ARIA = '將清掉的版本';
export const VERSION_BOOK_CONFIRM_OK = '清掉並儲存';
export const VERSION_BOOK_FULL_LOCKED_HINT =
  '全書版本已滿，而且都有備註。請先丟掉不需要的，再存新的。';
export const VERSION_BOOK_EVICTED_UNDO_BAR = '已清掉舊版';
export const VERSION_BOOK_EVICTED_UNDONE_HINT = '已把清掉的舊版放回版本清單';
export const VERSION_BOOK_RESTORE_OVER_LIMIT_TOAST =
  '已換成舊版；全書版本已超過上限，已暫時多留一份自動保存，請抽空整理。';

export function versionBookEvictedHint(count: number): string {
  return `已存成新版本，並清掉 ${formatInteger(count)} 份最舊、沒有備註的舊版。`;
}

export const UNTITLED_CHAPTER = '未命名章節';

/** 確認畫面每一列＝每一份將清掉的版本：章名與它自己的時間（章名空白時以「未命名章節」代替）。 */
export function versionBookEvictionLine(
  chapterTitle: string,
  timeLabel: string,
  index = 0,
  words = -1,
  note = '',
): string {
  const trimmed = String(chapterTitle).trim();
  const title = trimmed === '' ? UNTITLED_CHAPTER : trimmed;
  // 返工 2：同一分鐘存下的兩份也要認得出來——加上「第 N 份」序號、各自字數與備註（時間由呼叫端帶到秒）。
  const prefix = index > 0 ? `第 ${formatInteger(index)} 份　` : '';
  const wordPart = words >= 0 ? `・${formatInteger(words)} 字` : '';
  const notePart = String(note).trim() === '' ? '' : `・備註：${String(note).trim()}`;
  return `${prefix}${title}（${timeLabel}${wordPart}${notePart}）`;
}

// ---- WO-150 檔案頁與暫存位置提醒 ----
export const FILE_SIZE_LARGE_HINT = '這份稿子檔比較大了，建議抽空整理版本，或另存一份備份。';
export const LOCAL_STORAGE_FALLBACK_HINT =
  '這個裝置的暫存可能不穩，請盡快另存成檔案，以免字沒留下。';
export const LOCAL_BOOK_MIGRATE_FAIL_HINT = '這份未存檔稿還沒搬成功，請先另存成檔案。';
export const LOCAL_BOOK_CREATE_FAIL_HINT =
  '這個裝置的暫存空間寫入失敗，沒有建立新稿子。請稍後再試，或清出一些空間。';

/** 檔案頁提醒的位元組門檻：10 MiB。 */
export const FILE_SIZE_LARGE_BYTES = 10 * 1024 * 1024;

export function versionCompareMetaLabel(timeLabel: string | number, note = ''): string {
  const trimmed = String(note).trim();
  if (trimmed !== '') {
    return `舊版（${String(timeLabel)}・${trimmed}）對照${VERSION_COMPARE_CURRENT_LABEL}`;
  }
  return `舊版（${String(timeLabel)}）對照${VERSION_COMPARE_CURRENT_LABEL}`;
}
