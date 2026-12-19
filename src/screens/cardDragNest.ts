import type { FileCard } from '../db/projectFile';
import { buildFileCardTree, isDescendantOrSelf, moveCardToParent, type FileCardTreeNode } from '../domain/cardOps';

export const CARD_MOUSE_DRAG_THRESHOLD_PX = 6;
export const CARD_TOUCH_LONG_PRESS_MS = 400;
export const CARD_TOUCH_SCROLL_CANCEL_PX = 8;

export interface CardDragState {
  dragId: string | null;
  /** 放入某張母卡；與 dropTopLevel 互斥。 */
  dropTargetId: string | null;
  /** 指標停在頂部「變回頂層卡片」落點區。 */
  dropTopLevel: boolean;
}

export const IDLE_CARD_DRAG_STATE: CardDragState = {
  dragId: null,
  dropTargetId: null,
  dropTopLevel: false,
};

export type CardDragEvent =
  | { type: 'start'; cardId: string }
  | { type: 'hover'; targetId: string | null; topLevel?: boolean }
  | { type: 'pointerup' }
  | { type: 'pointercancel' }
  | { type: 'escape' };

export interface CardDragCommit {
  dragId: string;
  /** null 代表移回頂層。 */
  targetParentId: string | null;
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

function findTreeLevel(nodes: readonly FileCardTreeNode[], id: string): number | null {
  for (const node of nodes) {
    if (node.card.id === id) return node.level;
    const inner = findTreeLevel(node.children, id);
    if (inner !== null) return inner;
  }
  return null;
}

/** 判斷卡片是否可移回頂層：畫面層級須大於 0；頂層卡、孤兒卡（畫面視為 level 0）與循環被打斷者都不行。 */
export function canDropCardToTopLevel(cards: readonly FileCard[], dragCardId: string): boolean {
  const dragCard = cards.find((card) => card.id === dragCardId);
  if (!dragCard || !dragCard.parent_id) return false;
  const level = findTreeLevel(buildFileCardTree(cards, dragCard.category), dragCardId);
  return level !== null && level > 0;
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
    return { state: { ...IDLE_CARD_DRAG_STATE, dragId: event.cardId }, commit: null };
  }
  if (!state.dragId) {
    return { state, commit: null };
  }
  if (event.type === 'hover') {
    const topLevel = Boolean(event.topLevel) && canDropCardToTopLevel(cards, state.dragId);
    const nextTargetId =
      !topLevel && event.targetId && canDropCardIntoParent(cards, state.dragId, event.targetId)
        ? event.targetId
        : null;
    if (nextTargetId === state.dropTargetId && topLevel === state.dropTopLevel) {
      return { state, commit: null };
    }
    return {
      state: { dragId: state.dragId, dropTargetId: nextTargetId, dropTopLevel: topLevel },
      commit: null,
    };
  }
  if (event.type === 'pointercancel' || event.type === 'escape') {
    return { state: IDLE_CARD_DRAG_STATE, commit: null };
  }
  let commit: CardDragCommit | null = null;
  if (state.dropTopLevel && canDropCardToTopLevel(cards, state.dragId)) {
    commit = { dragId: state.dragId, targetParentId: null };
  } else if (state.dropTargetId && canDropCardIntoParent(cards, state.dragId, state.dropTargetId)) {
    commit = { dragId: state.dragId, targetParentId: state.dropTargetId };
  }
  return { state: IDLE_CARD_DRAG_STATE, commit };
}

/** 復用 moveCardToParent 將被拖曳卡片（含子孫）移入目標母卡；targetParentId 為 null 時移回頂層。 */
export function applyCardNestDrop(
  cards: readonly FileCard[],
  dragCardId: string,
  targetParentId: string | null,
): { nextCards: FileCard[]; moved: boolean } {
  const allowed =
    targetParentId === null
      ? canDropCardToTopLevel(cards, dragCardId)
      : canDropCardIntoParent(cards, dragCardId, targetParentId);
  if (!allowed) {
    return { nextCards: [...cards], moved: false };
  }
  const nextCards = moveCardToParent(cards, dragCardId, targetParentId);
  const updated = nextCards.find((card) => card.id === dragCardId);
  const moved = Boolean(updated && updated.parent_id === targetParentId);
  return { nextCards, moved };
}
