import { describe, expect, it } from 'vitest';
import type { FileCard } from '../db/projectFile';
import { DEFAULT_CARD_COLOR } from '../domain/cardOps';
import {
  CARD_MOUSE_DRAG_THRESHOLD_PX,
  applyCardNestDrop,
  canDropCardIntoParent,
  hasExceededDragDistance,
  reduceCardDrag,
  type CardDragState,
} from './cardDragNest';

function makeCard(overrides: Partial<FileCard> & { id: string }): FileCard {
  return {
    parent_id: null,
    category: 'character',
    title: '【範例】卡片',
    content: '【範例】內容',
    color: DEFAULT_CARD_COLOR,
    is_collapsed: 0,
    sort_order: 0,
    ...overrides,
  };
}

describe('卡片拖曳成為子卡片（cardDragNest）', () => {
  const aiCard = makeCard({ id: 'ai-1', category: 'ai_chat', title: '【範例】AI' });
  const worldCard = makeCard({ id: 'w-1', category: 'world', title: '【範例】地點' });
  const cards: FileCard[] = [
    aiCard,
    worldCard,
    makeCard({ id: 'a', title: '【範例】卡片 A', sort_order: 0 }),
    makeCard({ id: 'a1', parent_id: 'a', title: '【範例】A 的子卡', sort_order: 0 }),
    makeCard({ id: 'a1-1', parent_id: 'a1', title: '【範例】A 的孫卡', sort_order: 0 }),
    makeCard({ id: 'b', title: '【範例】卡片 B', sort_order: 1 }),
  ];

  it('把卡片 A 拖曳放到卡片 B 上：A 成為 B 的子卡，A 原有子孫跟著帶過去且其他分類不動', () => {
    let state: CardDragState = { dragId: null, dropTargetId: null };
    state = reduceCardDrag(state, { type: 'start', cardId: 'a' }, cards).state;
    state = reduceCardDrag(state, { type: 'hover', targetId: 'b' }, cards).state;
    expect(state.dropTargetId).toBe('b');

    const up = reduceCardDrag(state, { type: 'pointerup' }, cards);
    expect(up.state).toEqual({ dragId: null, dropTargetId: null });
    expect(up.commit).toEqual({ dragId: 'a', targetParentId: 'b' });

    const { nextCards, moved } = applyCardNestDrop(cards, up.commit!.dragId, up.commit!.targetParentId);
    expect(moved).toBe(true);
    expect(nextCards.find((c) => c.id === 'a')?.parent_id).toBe('b');
    expect(nextCards.find((c) => c.id === 'a1')?.parent_id).toBe('a');
    expect(nextCards.find((c) => c.id === 'a1-1')?.parent_id).toBe('a1');
    expect(nextCards.find((c) => c.id === 'ai-1')).toBe(aiCard);
    expect(nextCards.find((c) => c.id === 'w-1')).toBe(worldCard);
  });

  it('禁止拖進自己、子卡、孫卡、原本的直接母卡或不存在的卡片', () => {
    expect(canDropCardIntoParent(cards, 'a', 'a')).toBe(false);
    expect(canDropCardIntoParent(cards, 'a', 'a1')).toBe(false);
    expect(canDropCardIntoParent(cards, 'a', 'a1-1')).toBe(false);
    expect(canDropCardIntoParent(cards, 'a1', 'a')).toBe(false);
    expect(canDropCardIntoParent(cards, 'a', 'missing')).toBe(false);

    let state = reduceCardDrag({ dragId: null, dropTargetId: null }, { type: 'start', cardId: 'a' }, cards).state;
    for (const invalidTarget of ['a', 'a1', 'a1-1', 'missing']) {
      state = reduceCardDrag(state, { type: 'hover', targetId: invalidTarget }, cards).state;
      expect(state.dropTargetId).toBeNull();
    }
    const up = reduceCardDrag(state, { type: 'pointerup' }, cards);
    expect(up.commit).toBeNull();
    expect(applyCardNestDrop(cards, 'a', 'a1').moved).toBe(false);
    expect(applyCardNestDrop(cards, 'a1', 'a').moved).toBe(false);
  });

  it('拖出清單、按 Esc 或指標取消時乾淨還原，不會誤搬動', () => {
    let state = reduceCardDrag({ dragId: null, dropTargetId: null }, { type: 'start', cardId: 'a' }, cards).state;
    state = reduceCardDrag(state, { type: 'hover', targetId: 'b' }, cards).state;
    expect(state.dropTargetId).toBe('b');

    const leftList = reduceCardDrag(state, { type: 'hover', targetId: null }, cards);
    expect(leftList.state.dropTargetId).toBeNull();
    expect(reduceCardDrag(leftList.state, { type: 'pointerup' }, cards).commit).toBeNull();

    const escaped = reduceCardDrag(state, { type: 'escape' }, cards);
    expect(escaped.state).toEqual({ dragId: null, dropTargetId: null });
    expect(escaped.commit).toBeNull();

    const cancelled = reduceCardDrag(state, { type: 'pointercancel' }, cards);
    expect(cancelled.state).toEqual({ dragId: null, dropTargetId: null });
    expect(cancelled.commit).toBeNull();
  });

  it('小於門檻的移動不進入拖曳，保留單擊選卡', () => {
    expect(hasExceededDragDistance(100, 100, 103, 102, CARD_MOUSE_DRAG_THRESHOLD_PX)).toBe(false);
    expect(hasExceededDragDistance(100, 100, 106, 100, CARD_MOUSE_DRAG_THRESHOLD_PX)).toBe(true);
  });
});
