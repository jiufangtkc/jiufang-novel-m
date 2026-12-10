/**
 * WO-162：整理模式多選的純函式（卷、章、幕三層）。只用【範例】目錄。
 */
import { describe, expect, it } from 'vitest';
import { findNode, type ChapterNode } from '../data/demo';
import {
  batchImpact,
  childIdsOf,
  collapsedAbove,
  deletedRecordsFor,
  moveNodesTo,
  orderedByTree,
  placesOf,
  redirectAfterDelete,
  selectableIds,
  withoutNodes,
  type MoveDestination,
} from './chapterMulti';
import { withoutNode } from './chapterOps';
import { nodesAfterStructureUndo } from './structureUndo';

const scene = (id: string, content = ''): ChapterNode => ({ id, type: 'scene', title: `【範例】${id}`, content });
const chapter = (id: string, content = '', children?: ChapterNode[]): ChapterNode => ({
  id,
  type: 'file',
  title: `【範例】${id}`,
  progress: 'Draft',
  content,
  ...(children ? { children } : {}),
});
const volume = (id: string, children: ChapterNode[]): ChapterNode => ({
  id,
  type: 'folder',
  title: `【範例】${id}`,
  children,
});

/** v1(c1(s1 s2) c2) f1 v2(c3(s3) c4) f2(s4) */
function base(): ChapterNode[] {
  return [
    volume('v1', [chapter('c1', '一二', [scene('s1', '三四五'), scene('s2', '六')]), chapter('c2')]),
    chapter('f1'),
    volume('v2', [chapter('c3', '七', [scene('s3')]), chapter('c4')]),
    chapter('f2', '', [scene('s4')]),
  ];
}

function shape(nodes: readonly ChapterNode[] | null): string {
  return (nodes ?? [])
    .map((node) => (node.children?.length ? `${node.id}(${shape(node.children)})` : node.id))
    .join(' ');
}

const ORIGINAL = 'v1(c1(s1 s2) c2) f1 v2(c3(s3) c4) f2(s4)';

describe('WO-162 選取', () => {
  it('三層各自列出，依目錄順序', () => {
    expect(selectableIds(base(), 'volume')).toEqual(['v1', 'v2']);
    expect(selectableIds(base(), 'chapter')).toEqual(['c1', 'c2', 'f1', 'c3', 'c4', 'f2']);
    expect(selectableIds(base(), 'scene')).toEqual(['s1', 's2', 's3', 's4']);
  });

  it('某個上層底下的同層 id；上層不存在就是空的', () => {
    expect(childIdsOf(base(), 'v2', 'chapter')).toEqual(['c3', 'c4']);
    expect(childIdsOf(base(), 'c1', 'scene')).toEqual(['s1', 's2']);
    expect(childIdsOf(base(), 'v1', 'volume')).toEqual([]);
    expect(childIdsOf(base(), 'zzz', 'chapter')).toEqual([]);
  });

  it('依目錄由上到下排好，濾掉不存在的 id', () => {
    expect(orderedByTree(base(), ['f2', 'zzz', 'c3', 'c1'])).toEqual(['c1', 'c3', 'f2']);
    expect(orderedByTree(base(), ['v2', 'v1'])).toEqual(['v1', 'v2']);
    expect(orderedByTree(base(), ['s4', 's1'])).toEqual(['s1', 's4']);
  });
});

describe('WO-162 一次移動', () => {
  const moved = (ids: string[], destination: MoveDestination) => shape(moveNodesTo(base(), ids, destination));

  it('章：放到某章後面，在最上層就留最上層、在某卷就進該卷；勾選順序不影響結果', () => {
    expect(moved(['c3', 'c1'], { kind: 'after', id: 'f1' })).toBe('v1(c2) f1 c1(s1 s2) c3(s3) v2(c4) f2(s4)');
    expect(moved(['c3', 'c1'], { kind: 'after', id: 'c4' })).toBe('v1(c2) f1 v2(c4 c1(s1 s2) c3(s3)) f2(s4)');
  });

  it('章：某卷最前、最後；最上層最前、最後（卷混排）', () => {
    expect(moved(['c1', 'c3'], { kind: 'first-in', parentId: 'v2' })).toBe('v1(c2) f1 v2(c1(s1 s2) c3(s3) c4) f2(s4)');
    expect(moved(['c1', 'c3'], { kind: 'last-in', parentId: 'v1' })).toBe('v1(c2 c1(s1 s2) c3(s3)) f1 v2(c4) f2(s4)');
    expect(moved(['c1', 'c3'], { kind: 'first-in', parentId: null })).toBe('c1(s1 s2) c3(s3) v1(c2) f1 v2(c4) f2(s4)');
    expect(moved(['c1', 'c3'], { kind: 'last-in', parentId: null })).toBe('v1(c2) f1 v2(c4) f2(s4) c1(s1 s2) c3(s3)');
  });

  it('勾 8、5、6 搬走後仍是 5、6、8', () => {
    const nodes = [volume('v', ['5', '6', '7', '8'].map((id) => chapter(id))), chapter('9')];
    expect(shape(moveNodesTo(nodes, ['8', '5', '6'], { kind: 'after', id: '9' }))).toBe('v(7) 9 5 6 8');
  });

  it('幕：搬到別章的幕後面、某章最前、最後', () => {
    expect(moved(['s3', 's1'], { kind: 'after', id: 's4' })).toBe('v1(c1(s2) c2) f1 v2(c3 c4) f2(s4 s1 s3)');
    expect(moved(['s3', 's1'], { kind: 'first-in', parentId: 'c2' })).toBe('v1(c1(s2) c2(s1 s3)) f1 v2(c3 c4) f2(s4)');
    expect(moved(['s3', 's1'], { kind: 'last-in', parentId: 'f2' })).toBe('v1(c1(s2) c2) f1 v2(c3 c4) f2(s4 s1 s3)');
    expect(moved(['s4'], { kind: 'first-in', parentId: 'c1' })).toBe('v1(c1(s4 s1 s2) c2) f1 v2(c3(s3) c4) f2');
  });

  it('卷：卷後面、整本最前、整本最後；最上層的散章不動', () => {
    expect(moved(['v2'], { kind: 'after', id: 'v1' })).toBe('v1(c1(s1 s2) c2) v2(c3(s3) c4) f1 f2(s4)');
    expect(moved(['v2'], { kind: 'first-in', parentId: null })).toBe('v2(c3(s3) c4) v1(c1(s1 s2) c2) f1 f2(s4)');
    expect(moved(['v1'], { kind: 'last-in', parentId: null })).toBe('f1 v2(c3(s3) c4) f2(s4) v1(c1(s1 s2) c2)');
  });

  it('不合法的去處一律回 null', () => {
    const nodes = base();
    expect(moveNodesTo(nodes, ['c1', 'c3'], { kind: 'after', id: 'c3' })).toBeNull();
    expect(moveNodesTo(nodes, ['c1', 's3'], { kind: 'last-in', parentId: null })).toBeNull();
    expect(moveNodesTo(nodes, ['s1'], { kind: 'last-in', parentId: 'v1' })).toBeNull();
    expect(moveNodesTo(nodes, ['s1'], { kind: 'first-in', parentId: null })).toBeNull();
    expect(moveNodesTo(nodes, ['c1'], { kind: 'last-in', parentId: 'c2' })).toBeNull();
    expect(moveNodesTo(nodes, ['v1'], { kind: 'last-in', parentId: 'v2' })).toBeNull();
    expect(moveNodesTo(nodes, ['v1'], { kind: 'after', id: 'f1' })).toBeNull();
    expect(moveNodesTo(nodes, ['c1'], { kind: 'last-in', parentId: 'zzz' })).toBeNull();
    expect(moveNodesTo(nodes, ['zzz'], { kind: 'last-in', parentId: null })).toBeNull();
  });

  it('沒有任何變動時交回原本那些節點', () => {
    const nodes = base();
    const next = moveNodesTo(nodes, ['c1'], { kind: 'first-in', parentId: 'v1' })!;
    expect(next).toHaveLength(nodes.length);
    next.forEach((node, index) => expect(node).toBe(nodes[index]));
  });

  it('子孫、內容、id、進度不變，原本的目錄沒有被改到', () => {
    const nodes = base();
    const before = JSON.stringify(nodes);
    const next = moveNodesTo(nodes, ['c1'], { kind: 'last-in', parentId: 'v2' })!;
    expect(findNode(next, 'c1')).toEqual(findNode(nodes, 'c1'));
    expect(JSON.stringify(nodes)).toBe(before);
  });

  it('搬走後留下的空卷、空章還在', () => {
    expect(moved(['c3', 'c4'], { kind: 'last-in', parentId: 'v1' })).toBe('v1(c1(s1 s2) c2 c3(s3) c4) f1 v2 f2(s4)');
    expect(moved(['s3'], { kind: 'last-in', parentId: 'c1' })).toBe('v1(c1(s1 s2 s3) c2) f1 v2(c3 c4) f2(s4)');
  });
});

describe('WO-162 一次刪除', () => {
  it('連子孫一起移除；不存在的 id 略過', () => {
    expect(shape(withoutNodes(base(), ['c1', 'c3', 'zzz']))).toBe('v1(c2) f1 v2(c4) f2(s4)');
    expect(shape(withoutNodes(base(), ['v1']))).toBe('f1 v2(c3(s3) c4) f2(s4)');
    expect(shape(withoutNodes(base(), ['s1', 's4']))).toBe('v1(c1(s2) c2) f1 v2(c3(s3) c4) f2');
  });

  it('全都不存在、混層、超過 10 個都拒絕；剛好 10 個可以', () => {
    expect(withoutNodes(base(), ['zzz'])).toBeNull();
    expect(withoutNodes(base(), ['c1', 's3'])).toBeNull();
    const many = Array.from({ length: 11 }, (_, index) => chapter(`m${index}`));
    expect(withoutNodes(many, many.map((node) => node.id))).toBeNull();
    expect(withoutNodes(many, many.slice(0, 10).map((node) => node.id))).toHaveLength(1);
  });

  it('合計章數、幕數、字數', () => {
    expect(batchImpact(base(), ['c1', 'c3'])).toEqual({ chapters: 0, scenes: 3, words: 7 });
    expect(batchImpact(base(), ['s1', 's2'])).toEqual({ chapters: 0, scenes: 0, words: 4 });
    expect(batchImpact(base(), ['v1'])).toEqual({ chapters: 2, scenes: 2, words: 6 });
  });

  it('N 個各一筆紀錄，前後鄰居是刪除前的', () => {
    const records = deletedRecordsFor(base(), ['c4', 'c3'], 500);
    expect(records.map((record) => record.id)).toEqual(['del-500-c3', 'del-500-c4']);
    expect(records[0]).toMatchObject({ parentId: 'v2', index: 0, beforeIds: [], afterIds: ['c4'] });
    expect(records[1]).toMatchObject({ parentId: 'v2', index: 1, beforeIds: ['c3'], afterIds: [] });
  });

  it('正在看的章被刪：跳到沒被刪的鄰近章，不跳到同批的', () => {
    const redirect = (ids: string[], viewing: string) =>
      redirectAfterDelete(base(), withoutNodes(base(), ids)!, viewing);
    expect(redirect(['c1'], 'c1')).toEqual({ chapterId: 'c2' });
    expect(redirect(['c1', 'c2'], 'c1')).toEqual({ chapterId: 'f1' });
    expect(redirect(['f2'], 'f2')).toEqual({ chapterId: 'c4' });
    expect(redirect(['c1'], 's1')).toEqual({ chapterId: 'c2' });
    expect(redirect(['s1'], 's1')).toEqual({ chapterId: 'c1' });
    expect(redirect(['c1'], 'f1')).toBeNull();
    expect(redirect(['s1'], 'c1')).toBeNull();
    expect(redirect(['c1', 'c2', 'f1', 'c3', 'c4', 'f2'], 'c3')).toEqual({ chapterId: null });
  });

  it('切到幕時要展開的是收合著、裡面有幕的章和卷', () => {
    const nodes = base();
    nodes[0] = { ...nodes[0]!, expanded: false };
    nodes[2] = { ...nodes[2]!, expanded: false };
    nodes[3] = { ...nodes[3]!, expanded: false };
    expect(collapsedAbove(nodes, 'scene')).toEqual(['v1', 'v2', 'f2']);
  });
});

describe('WO-162 整批移動的復原', () => {
  const roundTrip = (ids: string[], destination: MoveDestination) => {
    const next = moveNodesTo(base(), ids, destination)!;
    return shape(nodesAfterStructureUndo(next, { kind: 'move-many', items: placesOf(base(), ids) }));
  };

  it('同層、跨卷、跨章都回到原本的上層與位置', () => {
    expect(roundTrip(['c1', 'c2'], { kind: 'last-in', parentId: 'v1' })).toBe(ORIGINAL);
    expect(roundTrip(['c1', 'f1', 'c4'], { kind: 'first-in', parentId: null })).toBe(ORIGINAL);
    expect(roundTrip(['c3', 'c1'], { kind: 'after', id: 'f2' })).toBe(ORIGINAL);
    expect(roundTrip(['s1', 's3', 's4'], { kind: 'first-in', parentId: 'c2' })).toBe(ORIGINAL);
    expect(roundTrip(['v2'], { kind: 'first-in', parentId: null })).toBe(ORIGINAL);
  });

  it('原本的卷不在了：章退到最上層最後面，不丟東西', () => {
    const items = placesOf(base(), ['c1', 'c3']);
    const next = moveNodesTo(base(), ['c1', 'c3'], { kind: 'first-in', parentId: null })!;
    const undone = nodesAfterStructureUndo(withoutNode(next, 'v1')!, { kind: 'move-many', items });
    expect(shape(undone)).toBe('f1 v2(c3(s3) c4) f2(s4) c1(s1 s2)');
  });

  it('原本的章不在了：幕退到全書最後一章最後面', () => {
    const items = placesOf(base(), ['s1']);
    const next = moveNodesTo(base(), ['s1'], { kind: 'last-in', parentId: 'c2' })!;
    const undone = nodesAfterStructureUndo(withoutNode(next, 'c1')!, { kind: 'move-many', items });
    expect(shape(undone)).toBe('v1(c2) f1 v2(c3(s3) c4) f2(s4 s1)');
  });
});
