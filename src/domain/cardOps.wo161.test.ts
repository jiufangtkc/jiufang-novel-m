import { describe, expect, it } from 'vitest';
import type { FileCard } from '../db/projectFile';
import { duplicateCard } from './cardOps';
import { sortTimelineStoryCards } from './timeline';

// WO-161（九方 2026-12-09 核准）：複製卡片只複製這一張，子卡片不複製。

function card(partial: Partial<FileCard> & Pick<FileCard, 'id'>): FileCard {
  return {
    parent_id: null,
    category: 'character',
    title: '',
    content: '',
    color: '#3C3F41',
    is_collapsed: 0,
    sort_order: 0,
    ...partial,
  };
}

const A = card({ id: 'a', title: '【範例】沈雨晴', sort_order: 0 });
const B = card({ id: 'b', title: '林夏', content: '【範例】旅館櫃檯的夜班', color: '#7A3E9D', sort_order: 1 });
const C = card({ id: 'c', title: '【範例】周明', sort_order: 2 });
const B_CHILD = card({ id: 'b-child', parent_id: 'b', title: '【範例】林夏的過去', sort_order: 0 });
const PLACE = card({ id: 'place', category: 'world', title: '【範例】霧港', sort_order: 0 });
const CHAT = card({ id: 'chat', category: 'ai_chat', title: '【範例】對話', sort_order: 0 });

const BASE: readonly FileCard[] = [A, B, C, B_CHILD, PLACE, CHAT];

function orderedIds(cards: readonly FileCard[], category: string, parentId: string | null): string[] {
  return cards
    .filter((c) => c.category === category && (c.parent_id ?? null) === parentId)
    .sort((x, y) => x.sort_order - y.sort_order)
    .map((c) => c.id);
}

describe('WO-161 duplicateCard（只複製這一張）', () => {
  it('1. 複製後多一張；新代號與所有原卡片不同；上層、分類、內容、顏色照抄', () => {
    const { cards, newCardId } = duplicateCard(BASE, 'b');
    expect(cards).toHaveLength(BASE.length + 1);
    expect(newCardId).not.toBeNull();
    expect(BASE.map((c) => c.id)).not.toContain(newCardId);
    const copy = cards.find((c) => c.id === newCardId)!;
    expect(copy.parent_id).toBe(B.parent_id);
    expect(copy.category).toBe(B.category);
    expect(copy.content).toBe(B.content);
    expect(copy.color).toBe(B.color);
    expect(copy.is_collapsed).toBe(B.is_collapsed);
  });

  it('2. 標題加「（副本）」；空標題或只有空白就維持原樣', () => {
    const named = duplicateCard(BASE, 'b');
    expect(named.cards.find((c) => c.id === named.newCardId)!.title).toBe('林夏（副本）');

    for (const title of ['', '   ']) {
      const src = card({ id: 'blank', title, sort_order: 3 });
      const res = duplicateCard([...BASE, src], 'blank');
      expect(res.newCardId).not.toBeNull();
      expect(res.cards.find((c) => c.id === res.newCardId)!.title).toBe(title);
    }
  });

  it('3. 同層 A、B、C，複製 B → A、B、B 副本、C', () => {
    const { cards, newCardId } = duplicateCard(BASE, 'b');
    expect(orderedIds(cards, 'character', null)).toEqual(['a', 'b', newCardId, 'c']);
    expect(cards.find((c) => c.id === 'a')!.sort_order).toBe(0);
    expect(cards.find((c) => c.id === 'b')!.sort_order).toBe(1);
    expect(cards.find((c) => c.id === newCardId)!.sort_order).toBe(2);
    expect(cards.find((c) => c.id === 'c')!.sort_order).toBe(3);
  });

  it('3b. 複製同層最後一張，新卡片排在最後', () => {
    const { cards, newCardId } = duplicateCard(BASE, 'c');
    expect(orderedIds(cards, 'character', null)).toEqual(['a', 'b', 'c', newCardId]);
  });

  it('4. 子卡片不複製：新卡片沒有子卡片，原子卡片仍在原卡片下', () => {
    const { cards, newCardId } = duplicateCard(BASE, 'b');
    expect(cards.filter((c) => c.parent_id === newCardId)).toEqual([]);
    expect(cards.filter((c) => c.parent_id === 'b').map((c) => c.id)).toEqual(['b-child']);
    expect(cards.find((c) => c.id === 'b-child')).toBe(B_CHILD);
  });

  it('4b. 複製子卡片：新卡片排在同一個上層下、原子卡片後面', () => {
    const { cards, newCardId } = duplicateCard(BASE, 'b-child');
    const copy = cards.find((c) => c.id === newCardId)!;
    expect(copy.parent_id).toBe('b');
    expect(orderedIds(cards, 'character', 'b')).toEqual(['b-child', newCardId]);
  });

  it('5. 時間線頂層事件：timelineOrder 相同、故事順序緊接原事件；storyTime、chapterId 照抄', () => {
    const e1 = card({ id: 'e1', category: 'timeline', title: '【範例】入住', sort_order: 0, timelineOrder: 0, storyTime: '第一夜', chapterId: 'ch-1' });
    const e2 = card({ id: 'e2', category: 'timeline', title: '【範例】停電', sort_order: 1, timelineOrder: 1, storyTime: '第二夜', chapterId: 'ch-2' });
    const e3 = card({ id: 'e3', category: 'timeline', title: '【範例】退房', sort_order: 2, timelineOrder: 2, chapterId: null });
    const before: readonly FileCard[] = [e1, e2, e3];

    const { cards, newCardId } = duplicateCard(before, 'e2');
    const copy = cards.find((c) => c.id === newCardId)!;
    expect(copy.timelineOrder).toBe(1);
    expect(copy.storyTime).toBe('第二夜');
    expect(copy.chapterId).toBe('ch-2');
    expect(sortTimelineStoryCards(cards).map((c) => c.id)).toEqual(['e1', 'e2', newCardId, 'e3']);
    // 其他事件的 timelineOrder 不變
    expect(cards.find((c) => c.id === 'e1')!.timelineOrder).toBe(0);
    expect(cards.find((c) => c.id === 'e3')!.timelineOrder).toBe(2);
  });

  it('5b. 原卡片沒有的時間線欄位，新卡片也不補上', () => {
    const { cards, newCardId } = duplicateCard(BASE, 'b');
    const copy = cards.find((c) => c.id === newCardId)!;
    expect('storyTime' in copy).toBe(false);
    expect('timelineOrder' in copy).toBe(false);
    expect('chapterId' in copy).toBe(false);
    expect('extraColumns' in copy).toBe(false);
  });

  it('6. extraColumns 照抄，而且不是同一個物件', () => {
    const extra = { mood: '【範例】緊張', weight: 3 };
    const src = card({ id: 'x', title: '【範例】附加欄位', sort_order: 3, extraColumns: extra });
    const { cards, newCardId } = duplicateCard([...BASE, src], 'x');
    const copy = cards.find((c) => c.id === newCardId)!;
    expect(copy.extraColumns).toEqual(extra);
    expect(copy.extraColumns).not.toBe(extra);
  });

  it('7. 找不到的代號、ai_chat 卡片：不新增，newCardId 為 null', () => {
    for (const id of ['missing', 'chat']) {
      const { cards, newCardId } = duplicateCard(BASE, id);
      expect(newCardId).toBeNull();
      expect(cards).toEqual(BASE);
      expect(cards).not.toBe(BASE);
    }
  });

  it('8. 其他分類、其他層的卡片物件參照不變；傳入的陣列與物件不被修改', () => {
    const snapshot = JSON.parse(JSON.stringify(BASE));
    const { cards } = duplicateCard(BASE, 'b');
    expect(cards.find((c) => c.id === 'place')).toBe(PLACE);
    expect(cards.find((c) => c.id === 'chat')).toBe(CHAT);
    expect(cards.find((c) => c.id === 'b-child')).toBe(B_CHILD);
    // 原卡片排序沒變動就保留原物件
    expect(cards.find((c) => c.id === 'a')).toBe(A);
    expect(cards.find((c) => c.id === 'b')).toBe(B);
    expect(JSON.parse(JSON.stringify(BASE))).toEqual(snapshot);
    expect(BASE).toHaveLength(6);
  });
});
