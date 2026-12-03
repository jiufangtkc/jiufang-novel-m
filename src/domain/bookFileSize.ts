import { FILE_SIZE_LARGE_BYTES } from '../copy/manuscriptVersionCopy';

/**
 * WO-150 決-3：這份稿在 App 空間的位元組超過 10 MiB 時，檔案頁多一句溫和提醒。
 * 讀不到大小（null／undefined／不是有限的非負數）就不提醒，不顯示錯誤數字。
 */
export function isLargeBookFile(byteLength: number | null | undefined): boolean {
  if (typeof byteLength !== 'number' || !Number.isFinite(byteLength) || byteLength < 0) return false;
  return byteLength > FILE_SIZE_LARGE_BYTES;
}
