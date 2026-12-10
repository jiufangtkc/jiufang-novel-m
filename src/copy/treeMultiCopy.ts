/**
 * WO-162：整理目錄多選的畫面文字（定稿，見《介面文案審查.md》第四節）。
 * 已有現行常數的句子沿用 userFacing.ts，這裡不另寫一份。
 */
import { formatInteger } from '../domain/formatNumber';

type Level = 'chapter' | 'scene';

export const MULTI_ENTER = '多選';
export const MULTI_END = '結束多選';
export const MULTI_MOVE = '移到…';
export const MULTI_LEVEL_LABEL: Record<Level, string> = { chapter: '章', scene: '幕' };
export const MULTI_NO_SCENE_IN_BOOK = '這本還沒有幕';
export const MULTI_PICK_HINT = '點一下來勾選';
export const MULTI_NO_SCENE_IN_CHAPTER = '沒有幕';

export const MULTI_MOVE_TITLE = '移到哪裡';
export const MULTI_ROOT_HEADING = '最上層（不放在任何卷）';
export const MULTI_ROOT_FIRST = '放到最上層最前面';
export const MULTI_ROOT_LAST_NOTE = '最上層最後面';
export const MULTI_VOLUME_FIRST = '放到這卷最前面';
export const MULTI_VOLUME_LAST = '放到這卷最後面';
export const MULTI_CHAPTER_FIRST = '放到這章最前面';
export const MULTI_CHAPTER_LAST = '放到這章最後面';
export const MULTI_CHAPTER_INTO = '放到這章裡';
export const MULTI_CHECKED_NOTE = '已勾';

export const MULTI_LIMIT_HINT = '最近刪除只留 10 項，更早的會被擠掉。';

export function multiMoveAfter(title: string): string {
  return `放到「${title}」後面`;
}

export function multiSelected(count: number, level: Level): string {
  return `已選 ${formatInteger(count)} ${MULTI_LEVEL_LABEL[level]}`;
}

export function multiOverLimit(count: number, level: Level): string {
  const unit = MULTI_LEVEL_LABEL[level];
  return `${multiSelected(count, level)}，一次最多刪 10 ${unit}，請分次刪`;
}

export function multiGroupCount(checked: number, total: number): string {
  return `已選 ${formatInteger(checked)}／${formatInteger(total)}`;
}

export function multiDeleteQuestion(count: number, level: Level): string {
  return `刪除這 ${formatInteger(count)} ${MULTI_LEVEL_LABEL[level]}？`;
}

export function multiDeletedToast(count: number, level: Level): string {
  return `已刪除 ${formatInteger(count)} ${MULTI_LEVEL_LABEL[level]}`;
}

export function multiMovedToast(count: number, level: Level): string {
  return `已移動 ${formatInteger(count)} ${MULTI_LEVEL_LABEL[level]}`;
}

export function multiCheckAria(title: string): string {
  return `勾選「${title}」`;
}

export function multiCheckGroupAria(title: string, level: Level): string {
  return `勾選「${title}」裡的全部${MULTI_LEVEL_LABEL[level]}`;
}
