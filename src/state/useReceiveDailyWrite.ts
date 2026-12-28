import { useSyncExternalStore } from 'react';
import {
  receiveDailyWriteSnapshot,
  subscribeReceiveDailyWrite,
  writeReceiveDailyWrite,
} from './dailyWriteLink';

/** WO-180：設定頁「接收日日寫傳來的文章」開關（預設關閉）。設定函式回傳是否真的存進本機。 */
export function useReceiveDailyWrite(): [boolean, (on: boolean) => boolean] {
  const on = useSyncExternalStore(subscribeReceiveDailyWrite, receiveDailyWriteSnapshot, () => false);
  return [on, writeReceiveDailyWrite];
}
