/**
 * WO-145：接收日日寫傳送的畫面用字（九方核准的暫定用字，不要自行改寫）。
 * 薄接收頁與主 App 共用；這個檔不 import 任何大型模組，薄接收頁才不會被拖進 sql.js。
 */

/** 預設書名；撞名時往後加「 2」「 3」。 */
export const DAILY_WRITE_BOOK_TITLE = '來自日日寫';

/** 同一篇有改過再傳，新章名後綴。 */
export const DAILY_WRITE_RESEND_SUFFIX = '（再次傳送）';

/** 接收頁成功畫面與最後一批 ack 的 message。 */
export const DAILY_WRITE_RECEIVED = '已收到';

/** 接收失敗、請改用備援。 */
export const DAILY_WRITE_FAILED = '這次沒有收下，請回到日日寫改用文字檔匯出。';

/** 空間不夠。 */
export const DAILY_WRITE_NO_SPACE =
  '這個裝置的儲存空間不夠，請先清理稿子，或改用日日寫的文字檔匯出。';

/** 格式太新、這版本還不懂。 */
export const DAILY_WRITE_UNSUPPORTED = '這次傳來的格式，目前這個版本還不能用。';

/** 接收頁在等資料時的說明（只在還沒收到時短暫出現）。 */
export const DAILY_WRITE_WAITING = '正在等日日寫傳來文章…';

/** 資料已暫存、正在放進稿子時的說明。 */
export const DAILY_WRITE_PLACING = '正在放進「來自日日寫」…';

/**
 * 傳完後在目錄看到的短句（WO-180：「已放進」才代表真的放好，和「已收到」分開）。
 * 沒有略過就只寫新增；不報 0 字篇數（那是日日寫的責任）。
 */
export function dailyWriteArrivalToast(added: number, skippedUnchanged: number): string {
  if (added === 0) return '這次沒有新增章，傳來的文章之前都已經放進「來自日日寫」了';
  const head = `已放進「來自日日寫」：新增 ${added} 章`;
  return skippedUnchanged > 0 ? `${head}，略過 ${skippedUnchanged} 篇沒改過的` : head;
}

/**
 * WO-180：薄接收頁已把文章收進暫存、還沒放進稿子時的畫面字。
 * 只給畫面看；回給日日寫的協定字串仍是 DAILY_WRITE_RECEIVED（不可改）。
 */
export const DAILY_WRITE_RECEIVED_PLACING = '已收到日日寫傳來的文章，正在放進「來自日日寫」…';

/**
 * 返工：文章已安全收進暫存、但還沒放進稿子（例如空間不夠）。
 * 網址上的傳送代號會留著，按「再試一次」就會再放一次，不必回日日寫重傳。
 */
export const DAILY_WRITE_PLACE_RETRY_NO_SPACE =
  '這個裝置的儲存空間不夠，文章還沒放進稿子。文章已經收下，日日寫裡的原文也還在。請先清出一些空間，再按「再試一次」。';
export const DAILY_WRITE_PLACE_RETRY =
  '文章已經收下，但還沒放進稿子。日日寫裡的原文還在。按「再試一次」就會再放一次。';

/** 失敗提示條上的按鈕。 */
export const DAILY_WRITE_RETRY_BUTTON = '再試一次';

/** 關掉接收開關時，日日寫傳來文章的說明（文章沒有收下、日日寫原文不動）。 */
export const DAILY_WRITE_RECEIVE_OFF =
  '現在沒有接收日日寫傳來的文章，這次傳來的文章沒有放進稿子。日日寫裡的原文還在。要接收的話，打開一份稿子，到「設定」的「連動設定」開啟。';

/** 提示條上「知道了」按鈕。 */
export const DAILY_WRITE_NOTICE_DISMISS = '知道了';

/** 薄接收頁沒有連到日日寫（例如升版後第一次傳送被舊快取攔下、連線已斷）。 */
export const DAILY_WRITE_NO_OPENER = '這個頁面沒有連到日日寫。請回到日日寫，再按一次傳送。';
