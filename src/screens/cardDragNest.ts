import type { FileCard } from '../db/projectFile';
import { isDescendantOrSelf, moveCardToParent } from '../domain/cardOps';

export const CARD_MOUSE_DRAG_THRESHOLD_PX = 6;
export const CARD_TOUCH_LONG_PRESS_MS = 400;
export const CARD_TOUCH_SCROLL_CANCEL_PX = 8;

export interface CardDragState {
  dragId: string | null;
  dropTargetId: string | null;
}

export type CardDragEvent =
  | { type: 'start'; cardId: string }
  | { type: 'hover'; targetId: string | null }
  | { type: 'pointerup' }
  | { type: 'pointercancel' }
  | { type: 'escape' };

export interface CardDragCommit {
  dragId: string;
  targetParentId: string;
}

/** 判斷指標移動距離是否達到拖曳門檻，避免干擾單擊選取。 */
export function hasExceededDragDistance(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  thresholdPx: number,
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) >= thresholdPx;
}

/** 判斷卡片是否可放入目標母卡：排除自己、子孫及已經是該母卡直接子卡的情況。 */
export function canDropCardIntoParent(
  cards: readonly FileCard[],
  dragCardId: string,
  targetParentId: string,
): boolean {
  if (!dragCardId || !targetParentId) return false;
  const dragCard = cards.find((card) => card.id === dragCardId);
  const targetCard = cards.find((card) => card.id === targetParentId);
  if (!dragCard || !targetCard) return false;
  if (isDescendantOrSelf(cards, dragCardId, targetParentId)) return false;
  if ((dragCard.parent_id ?? null) === targetParentId) return false;
  return true;
}

/** 管理卡片清單拖曳成為子卡片的狀態機，僅在合法目標放開時提交搬移。 */
export function reduceCardDrag(
  state: CardDragState,
  event: CardDragEvent,
  cards: readonly FileCard[],
): { state: CardDragState; commit: CardDragCommit | null } {
  if (event.type === 'start') {
    return { state: { dragId: event.cardId, dropTargetId: null }, commit: null };
  }
  if (!state.dragId) {
    return { state, commit: null };
  }
  if (event.type === 'hover') {
    const nextTargetId =
      event.targetId && canDropCardIntoParent(cards, state.dragId, event.targetId)
        ? event.targetId
        : null;
    if (nextTargetId === state.dropTargetId) {
      return { state, commit: null };
    }
    return {
      state: { dragId: state.dragId, dropTargetId: nextTargetId },
      commit: null,
    };
  }
  if (event.type === 'pointercancel' || event.type === 'escape') {
    return { state: { dragId: null, dropTargetId: null }, commit: null };
  }
  const commit =
    state.dropTargetId && canDropCardIntoParent(cards, state.dragId, state.dropTargetId)
      ? { dragId: state.dragId, targetParentId: state.dropTargetId }
      : null;
  return { state: { dragId: null, dropTargetId: null }, commit };
}

/** 復用 moveCardToParent 將被拖曳卡片（含子孫）移入目標母卡。 */
export function applyCardNestDrop(
  cards: readonly FileCard[],
  dragCardId: string,
  targetParentId: string,
): { nextCards: FileCard[]; moved: boolean } {
  if (!canDropCardIntoParent(cards, dragCardId, targetParentId)) {
    return { nextCards: [...cards], moved: false };
  }
  const nextCards = moveCardToParent(cards, dragCardId, targetParentId);
  const updated = nextCards.find((card) => card.id === dragCardId);
  const moved = Boolean(updated && updated.parent_id === targetParentId);
  return { nextCards, moved };
}
