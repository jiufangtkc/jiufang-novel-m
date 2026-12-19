import { describe, expect, it } from 'vitest';
import type { FileCard } from '../db/projectFile';
import { DEFAULT_CARD_COLOR } from '../domain/cardOps';
import {
  CARD_MOUSE_DRAG_THRESHOLD_PX,
  applyCardNestDrop,
  IDLE_CARD_DRAG_STATE,
  canDropCardIntoParent,
  canDropCardToTopLevel,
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
    let state: CardDragState = IDLE_CARD_DRAG_STATE;
    state = reduceCardDrag(state, { type: 'start', cardId: 'a' }, cards).state;
    state = reduceCardDrag(state, { type: 'hover', targetId: 'b' }, cards).state;
    expect(state.dropTargetId).toBe('b');

    const up = reduceCardDrag(state, { type: 'pointerup' }, cards);
    expect(up.state).toEqual(IDLE_CARD_DRAG_STATE);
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

    let state = reduceCardDrag(IDLE_CARD_DRAG_STATE, { type: 'start', cardId: 'a' }, cards).state;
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
    let state = reduceCardDrag(IDLE_CARD_DRAG_STATE, { type: 'start', cardId: 'a' }, cards).state;
    state = reduceCardDrag(state, { type: 'hover', targetId: 'b' }, cards).state;
    expect(state.dropTargetId).toBe('b');

    const leftList = reduceCardDrag(state, { type: 'hover', targetId: null }, cards);
    expect(leftList.state.dropTargetId).toBeNull();
    expect(reduceCardDrag(leftList.state, { type: 'pointerup' }, cards).commit).toBeNull();

    const escaped = reduceCardDrag(state, { type: 'escape' }, cards);
    expect(escaped.state).toEqual(IDLE_CARD_DRAG_STATE);
    expect(escaped.commit).toBeNull();

    const cancelled = reduceCardDrag(state, { type: 'pointercancel' }, cards);
    expect(cancelled.state).toEqual(IDLE_CARD_DRAG_STATE);
    expect(cancelled.commit).toBeNull();
  });

  it('小於門檻的移動不進入拖曳，保留單擊選卡', () => {
    expect(hasExceededDragDistance(100, 100, 103, 102, CARD_MOUSE_DRAG_THRESHOLD_PX)).toBe(false);
    expect(hasExceededDragDistance(100, 100, 106, 100, CARD_MOUSE_DRAG_THRESHOLD_PX)).toBe(true);
  });

  describe('子卡片拖出變回頂層', () => {
    const orphan = makeCard({ id: 'orphan', parent_id: 'missing', sort_order: 5 });
    const crossCategory = makeCard({ id: 'cross', category: 'world', parent_id: 'a', sort_order: 6 });
    const all = [...cards, orphan, crossCategory];
    const drag = (id: string, hover: { targetId: string | null; topLevel?: boolean }) => {
      const started = reduceCardDrag(IDLE_CARD_DRAG_STATE, { type: 'start', cardId: id }, all).state;
      return reduceCardDrag(started, { type: 'hover', ...hover }, all).state;
    };

    it('子卡片放進頂層落點區後放開：提交 targetParentId 為 null，且孫卡片整個子樹保留', () => {
      const hovered = drag('a1', { targetId: null, topLevel: true });
      expect(hovered.dropTopLevel).toBe(true);
      expect(hovered.dropTargetId).toBeNull();
      const up = reduceCardDrag(hovered, { type: 'pointerup' }, all);
      expect(up.state).toEqual(IDLE_CARD_DRAG_STATE);
      expect(up.commit).toEqual({ dragId: 'a1', targetParentId: null });

      const { nextCards, moved } = applyCardNestDrop(all, 'a1', null);
      expect(moved).toBe(true);
      expect(nextCards.find((c) => c.id === 'a1')?.parent_id).toBeNull();
      expect(nextCards.find((c) => c.id === 'a1-1')?.parent_id).toBe('a1');
      expect(nextCards.find((c) => c.id === 'a')?.parent_id).toBeNull();
    });

    it('折疊中的子卡片（底下有孫卡）拖出後子樹同樣完整', () => {
      const collapsed = all.map((c) => (c.id === 'a1' ? { ...c, is_collapsed: 1 } : c));
      const { nextCards, moved } = applyCardNestDrop(collapsed, 'a1', null);
      expect(moved).toBe(true);
      expect(nextCards.find((c) => c.id === 'a1')?.parent_id).toBeNull();
      expect(nextCards.find((c) => c.id === 'a1-1')?.parent_id).toBe('a1');
    });

    it('頂層卡與孤兒卡不可移回頂層，也不會被提交', () => {
      for (const id of ['a', 'b', 'orphan', 'missing']) {
        expect(canDropCardToTopLevel(all, id)).toBe(false);
        expect(applyCardNestDrop(all, id, null).moved).toBe(false);
        const hovered = drag(id, { targetId: null, topLevel: true });
        expect(hovered.dropTopLevel).toBe(false);
        expect(reduceCardDrag(hovered, { type: 'pointerup' }, all).commit).toBeNull();
      }
      expect(canDropCardToTopLevel(all, 'cross')).toBe(false);
      expect(canDropCardToTopLevel(all, 'a1')).toBe(true);
    });

    it('指標離開落點區後放開不提交；Esc、pointercancel 乾淨取消', () => {
      const hovered = drag('a1', { targetId: null, topLevel: true });
      const left = reduceCardDrag(hovered, { type: 'hover', targetId: null, topLevel: false }, all);
      expect(left.state.dropTopLevel).toBe(false);
      expect(reduceCardDrag(left.state, { type: 'pointerup' }, all).commit).toBeNull();
      for (const type of ['escape', 'pointercancel'] as const) {
        const cancelled = reduceCardDrag(hovered, { type }, all);
        expect(cancelled.state).toEqual(IDLE_CARD_DRAG_STATE);
        expect(cancelled.commit).toBeNull();
      }
    });
  });
});
