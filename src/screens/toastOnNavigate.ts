import { REMOVE_FROM_DEVICE_LEFTOVERS } from '../copy/userFacing';

/**
 * WO-158：換分頁／換畫面時，Workspace 會清掉畫面上的提示（WO-93）。
 * 「取代同一本稿」時，舊稿的零碎暫存提示是在開檔完成、切到新稿寫作頁「之前」發出的，
 * 切頁當下清掉的話使用者就看不到。只有這一句切頁後保留，其餘提示照舊切頁就清。
 * 保留下來的提示照既有的計時自己消失。
 */
export function survivesPathChange(toast: string): boolean {
  return toast === REMOVE_FROM_DEVICE_LEFTOVERS;
}
