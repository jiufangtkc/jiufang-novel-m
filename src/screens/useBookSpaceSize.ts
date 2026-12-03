import { useEffect, useState } from 'react';
import { getBook } from '../db/library';

/**
 * WO-150：讀這份稿在 App 空間的位元組大小（只在進檔案頁、或暫存時間變動時讀一次）。
 * 讀不到（沒有 App 空間、還沒暫存、讀取失敗）回傳 null，畫面就不提醒。
 */
export function useBookSpaceSize(bookKey: string | null, refreshToken: unknown): number | null {
  const [size, setSize] = useState<number | null>(null);
  useEffect(() => {
    if (!bookKey) {
      setSize(null);
      return;
    }
    let cancelled = false;
    void getBook(bookKey)
      .then((stored) => {
        if (!cancelled) setSize(stored ? stored.bytes.byteLength : null);
      })
      .catch(() => {
        if (!cancelled) setSize(null);
      });
    return () => {
      cancelled = true;
    };
  }, [bookKey, refreshToken]);
  return size;
}
