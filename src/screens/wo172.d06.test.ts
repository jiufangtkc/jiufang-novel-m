/**
 * D-06：WO-172 補強測試（只在 node 環境執行，不依賴瀏覽器）。
 * 1. 卡片拖曳：連續拖曳的來回、同層排序、循環防護、原陣列不被改動。
 * 2. 幕右鍵「在下方新增一幕」：與 WriteScreen.addSceneBelow 相同的呼叫順序
 *    （createScene → insertSceneBelow → 展開），驗證順序、命名、展開與選取目標。
 */
import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { findNode } from '../data/demo';
import type { FileCard } from '../db/projectFile';
import { DEFAULT_CARD_COLOR } from '../domain/cardOps';
import { insertSceneBelow, locateNode } from '../domain/chapterOps';
import { createScene } from '../domain/outline';
import {
  applyCardNestDrop,
  canDropCardIntoParent,
  IDLE_CARD_DRAG_STATE,
  reduceCardDrag,
  type CardDragState,
} from './cardDragNest';

function makeCard(overrides: Partial<FileCard> & { id: string }): FileCard {
  return {
    parent_id: null,
    category: 'character',
    title: `【範例】${overrides.id}`,
    content: '【範例】內容',
    color: DEFAULT_CARD_COLOR,
    is_collapsed: 0,
    sort_order: 0,
    ...overrides,
  };
}

const parentOf = (cards: readonly FileCard[], id: string) => cards.find((c) => c.id === id)?.parent_id;
const childIds = (cards: readonly FileCard[], parent: string | null) =>
  cards
    .filter((c) => (c.parent_id ?? null) === parent && c.category === 'character')
    .sort((x, y) => x.sort_order - y.sort_order)
    .map((c) => c.id);

/** 模擬一次完整拖曳：開始 → 停在目標（或頂層落點區）→ 放開，回傳放開後的卡片。 */
function dragAndDrop(
  cards: FileCard[],
  dragId: string,
  hover: { targetId: string | null; topLevel?: boolean },
): { cards: FileCard[]; committed: boolean; state: CardDragState } {
  let state = reduceCardDrag(IDLE_CARD_DRAG_STATE, { type: 'start', cardId: dragId }, cards).state;
  state = reduceCardDrag(state, { type: 'hover', ...hover }, cards).state;
  const up = reduceCardDrag(state, { type: 'pointerup' }, cards);
  if (!up.commit) return { cards, committed: false, state: up.state };
  const { nextCards, moved } = applyCardNestDrop(cards, up.commit.dragId, up.commit.targetParentId);
  return { cards: nextCards, committed: moved, state: up.state };
}

describe('D-06 WO-172 卡片拖曳（補強）', () => {
  const base: FileCard[] = [
    makeCard({ id: 'a', sort_order: 0 }),
    makeCard({ id: 'a1', parent_id: 'a', sort_order: 0 }),
    makeCard({ id: 'a1x', parent_id: 'a1', sort_order: 0 }),
    makeCard({ id: 'b', sort_order: 1 }),
    makeCard({ id: 'b1', parent_id: 'b', sort_order: 0 }),
    makeCard({ id: 'c', sort_order: 2 }),
  ];

  it('拖進另一張卡後，新子卡排在該母卡原有子卡的最後面，且不更動原陣列', () => {
    const snapshot = JSON.parse(JSON.stringify(base));
    const result = dragAndDrop(base, 'c', { targetId: 'b' });
    expect(result.committed).toBe(true);
    expect(parentOf(result.cards, 'c')).toBe('b');
    expect(childIds(result.cards, 'b')).toEqual(['b1', 'c']);
    expect(childIds(result.cards, null)).toEqual(['a', 'b']);
    expect(base).toEqual(snapshot);
    expect(result.state).toEqual(IDLE_CARD_DRAG_STATE);
  });

  it('子卡片拖回最上層：排在頂層最後面，原本的孫卡仍跟著它', () => {
    const result = dragAndDrop(base, 'a1', { targetId: null, topLevel: true });
    expect(result.committed).toBe(true);
    expect(parentOf(result.cards, 'a1')).toBeNull();
    expect(childIds(result.cards, null)).toEqual(['a', 'b', 'c', 'a1']);
    expect(parentOf(result.cards, 'a1x')).toBe('a1');
    expect(childIds(result.cards, 'a')).toEqual([]);
  });

  it('來回拖曳：頂層卡拖進別人再拖回頂層，回到頂層且子樹完整', () => {
    const nested = dragAndDrop(base, 'a', { targetId: 'c' });
    expect(parentOf(nested.cards, 'a')).toBe('c');
    const back = dragAndDrop(nested.cards, 'a', { targetId: null, topLevel: true });
    expect(back.committed).toBe(true);
    expect(parentOf(back.cards, 'a')).toBeNull();
    expect(parentOf(back.cards, 'a1')).toBe('a');
    expect(parentOf(back.cards, 'a1x')).toBe('a1');
    expect(childIds(back.cards, 'c')).toEqual([]);
  });

  it('防止循環：A 拖進 B 之後，不能再把 B 拖進 A 或 A 的子孫', () => {
    const nested = dragAndDrop(base, 'a', { targetId: 'b' }).cards;
    expect(parentOf(nested, 'a')).toBe('b');
    for (const target of ['a', 'a1', 'a1x']) {
      expect(canDropCardIntoParent(nested, 'b', target)).toBe(false);
      const attempt = dragAndDrop(nested, 'b', { targetId: target });
      expect(attempt.committed).toBe(false);
      expect(attempt.cards).toBe(nested);
    }
  });

  it('自我嵌套與重複拖進同一母卡都不提交，卡片資料維持不變', () => {
    for (const [dragId, target] of [
      ['a', 'a'],
      ['a1', 'a'],
      ['b1', 'b'],
    ] as const) {
      const attempt = dragAndDrop(base, dragId, { targetId: target });
      expect(attempt.committed).toBe(false);
      expect(attempt.cards).toBe(base);
    }
    // 直接呼叫搬移函式也一樣被擋下
    expect(applyCardNestDrop(base, 'a', 'a').moved).toBe(false);
    expect(applyCardNestDrop(base, 'a', 'a1x').moved).toBe(false);
  });

  it('頂層卡不能「拖回頂層」，落點區無效時放開不搬動', () => {
    const attempt = dragAndDrop(base, 'b', { targetId: null, topLevel: true });
    expect(attempt.committed).toBe(false);
    expect(parentOf(attempt.cards, 'b')).toBeNull();
  });

  it('沒有開始拖曳時收到停留或放開事件，狀態與提交都不變', () => {
    const hover = reduceCardDrag(IDLE_CARD_DRAG_STATE, { type: 'hover', targetId: 'b' }, base);
    expect(hover.state).toEqual(IDLE_CARD_DRAG_STATE);
    expect(hover.commit).toBeNull();
    expect(reduceCardDrag(IDLE_CARD_DRAG_STATE, { type: 'pointerup' }, base).commit).toBeNull();
  });
});

function scene(id: string, title: string): ChapterNode {
  return { id, type: 'scene', title, progress: 'Draft', content: `${title}正文` };
}

function outline(): ChapterNode[] {
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '第一卷',
      expanded: true,
      children: [
        {
          id: 'c1',
          type: 'file',
          title: '第一章',
          content: '',
          expanded: false,
          children: [scene('s1', '幕 1　甲'), scene('s2', '幕 2　乙')],
        },
        { id: 'c2', type: 'file', title: '第二章', content: '', children: [scene('t1', '幕 1　丙')] },
      ],
    },
  ];
}

/** 與 WriteScreen.addSceneBelow 相同的資料流程（不含畫面）。 */
function addSceneBelow(nodes: ChapterNode[], anchorId: string, id: string) {
  const location = locateNode(nodes, anchorId);
  const parentChapter = location?.parentId ? findNode(nodes, location.parentId) : null;
  if (!parentChapter || parentChapter.type !== 'file') return null;
  const created = createScene(parentChapter, id);
  const next = insertSceneBelow(nodes, anchorId, created);
  return next ? { next, created } : null;
}

describe('D-06 WO-172 幕右鍵「在下方新增一幕」（補強）', () => {
  it('新幕緊接在被點的幕後面，命名依該章幕數遞增，並成為要選取、取名的目標', () => {
    const nodes = outline();
    const result = addSceneBelow(nodes, 's1', 'sc-new')!;
    expect(result.created.title).toBe('幕 3　新幕');
    const chapter = findNode(result.next, 'c1')!;
    expect(chapter.children!.map((n) => n.id)).toEqual(['s1', 'sc-new', 's2']);
    expect(locateNode(result.next, 'sc-new')).toEqual({ parentId: 'c1', index: 1 });
    // 被選取與取名的新幕確實存在、為幕、內容為空
    const picked = findNode(result.next, 'sc-new')!;
    expect(picked.type).toBe('scene');
    expect(picked.content).toBe('');
  });

  it('所在章原本收合時會自動展開，其他章與卷不受影響', () => {
    const nodes = outline();
    const { next } = addSceneBelow(nodes, 's2', 'sc-new')!;
    expect(findNode(next, 'c1')!.expanded).toBe(true);
    expect(findNode(next, 'v1')!.expanded).toBe(true);
    expect(findNode(next, 'c2')).toEqual(findNode(nodes, 'c2'));
    // 原樹未被改動
    expect(findNode(nodes, 'c1')!.expanded).toBe(false);
    expect(findNode(nodes, 'c1')!.children!.map((n) => n.id)).toEqual(['s1', 's2']);
  });

  it('連續在不同幕下方新增：每次都插在被點的那一幕正後方，順序穩定', () => {
    let nodes = outline();
    nodes = addSceneBelow(nodes, 's1', 'n1')!.next;
    nodes = addSceneBelow(nodes, 's1', 'n2')!.next;
    nodes = addSceneBelow(nodes, 'n1', 'n3')!.next;
    expect(findNode(nodes, 'c1')!.children!.map((n) => n.id)).toEqual(['s1', 'n2', 'n1', 'n3', 's2']);
    expect(findNode(nodes, 'c2')!.children!.map((n) => n.id)).toEqual(['t1']);
  });

  it('在章或卷上不會新增一幕（只有幕才有這個選項）', () => {
    const nodes = outline();
    expect(addSceneBelow(nodes, 'c1', 'x')).toBeNull();
    expect(addSceneBelow(nodes, 'v1', 'x')).toBeNull();
    expect(addSceneBelow(nodes, 'missing', 'x')).toBeNull();
  });
});
