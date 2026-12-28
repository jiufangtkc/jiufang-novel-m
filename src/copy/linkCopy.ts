/**
 * WO-180：設定頁「連動設定」區塊的畫面用字（九方 2026-12-17 定案：一律稱「日日寫」、開關與提示寫「文章」）。
 */

export const LINK_SECTION = '連動設定';
export const LINK_SECTION_HINT =
  '跟日日寫之間的連動，都可以在這裡開關。文章不會自己傳出去，也不會經過網路傳到別的地方。';

export const LINK_RECEIVE_TITLE = '接收日日寫傳來的文章';
export const LINK_RECEIVE_HINT = '預設關閉。開啟後，日日寫傳來的文章會放進「來自日日寫」';

export const LINK_RECEIVE_SAVE_FAILED = '無法儲存這個設定，請確認瀏覽器沒有封鎖本機儲存';

export function linkReceiveAria(on: boolean): string {
  return on ? `${LINK_RECEIVE_TITLE}，已開啟，點兩下關閉` : `${LINK_RECEIVE_TITLE}，已關閉，點兩下開啟`;
}

export const LINK_EXPORT_TITLE = '匯出寫作字數給日日寫（參考用）';
export const LINK_EXPORT_HINT = '檔案只含日期與字數，不含書名、章名或內文。可在日日寫匯入，當作參考紀錄';
export const LINK_EXPORT_DONE = '已匯出寫作字數，可到日日寫匯入';
export const LINK_EXPORT_EMPTY = '目前還沒有寫作字數可以匯出';
export const LINK_EXPORT_FAILED = '這次沒有匯出成功，請再試一次';
