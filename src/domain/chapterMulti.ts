/**
 * WO-162：整理模式的多選。純函式，卷、章、幕三層通用（畫面目前只開放章、幕）。
 */
import { findNode, type ChapterNode } from '../data/demo';
import type { FileCard } from '../db/projectFile';
import { locateNode, parentAllows, removalImpact, siblingOrders, writingOrder } from './chapterOps';
import { deletedFromNode, DELETED_LIMIT, type DeletedRecord } from './chapterVersions';

export type MultiLevel = 'volume' | 'chapter' | 'scene';

export type MoveDestination =
  | { kind: 'after'; id: string }
  | { kind: 'first-in'; parentId: string | null }
  | { kind: 'last-in'; parentId: string | null };

export interface NodePlace {
  id: string;
  parentId: string | null;
  index: number;
}

const LEVEL_TYPE: Record<MultiLevel, ChapterNode['type']> = {
  volume: 'folder',
  chapter: 'file',
  scene: 'scene',
};

/** 目錄由上到下（含收合的）。 */
function allNodes(nodes: readonly ChapterNode[]): ChapterNode[] {
  const rows: ChapterNode[] = [];
  const walk = (list: readonly ChapterNode[]) => {
    for (const node of list) {
      rows.push(node);
      if (node.children) walk(node.children);
    }
  };
  walk(nodes);
  return rows;
}

export function selectableIds(nodes: readonly ChapterNode[], level: MultiLevel): string[] {
  return allNodes(nodes)
    .filter((node) => node.type === LEVEL_TYPE[level])
    .map((node) => node.id);
}

export function childIdsOf(nodes: readonly ChapterNode[], parentId: string, level: MultiLevel): string[] {
  return selectableIds(findNode(nodes, parentId)?.children ?? [], level);
}

export function orderedByTree(nodes: readonly ChapterNode[], ids: Iterable<string>): string[] {
  const wanted = new Set(ids);
  return allNodes(nodes)
    .filter((node) => wanted.has(node.id))
    .map((node) => node.id);
}

/** 依目錄順序取出被選的節點；沒有任何一個、或混了不同層就回 null。 */
function pickSameLevel(nodes: readonly ChapterNode[], ids: Iterable<string>): ChapterNode[] | null {
  const wanted = new Set(ids);
  const picked = allNodes(nodes).filter((node) => wanted.has(node.id));
  const type = picked[0]?.type;
  if (!type || picked.some((node) => node.type !== type)) return null;
  return picked;
}

function strip(list: readonly ChapterNode[], gone: ReadonlySet<string>): ChapterNode[] {
  return list
    .filter((node) => !gone.has(node.id))
    .map((node) => (node.children ? { ...node, children: strip(node.children, gone) } : node));
}

export function moveNodesTo(
  nodes: readonly ChapterNode[],
  ids: Iterable<string>,
  destination: MoveDestination,
): ChapterNode[] | null {
  const moving = pickSameLevel(nodes, ids);
  if (!moving) return null;
  const gone = new Set(moving.map((node) => node.id));
  const type = moving[0]!.type;

  let parentId: string | null;
  if (destination.kind === 'after') {
    if (gone.has(destination.id) || findNode(nodes, destination.id)?.type !== type) return null;
    parentId = locateNode(nodes, destination.id)!.parentId;
  } else {
    parentId = destination.parentId;
  }
  const parent = parentId == null ? null : findNode(nodes, parentId);
  if (parentId != null && !parent) return null;
  if (!parentAllows(parent, type)) return null;

  const rest = strip(nodes, gone);
  const place = (list: readonly ChapterNode[]): ChapterNode[] => {
    const next = list.slice();
    let at = next.length;
    if (destination.kind === 'first-in') at = 0;
    if (destination.kind === 'after') at = next.findIndex((node) => node.id === destination.id) + 1;
    next.splice(at, 0, ...moving);
    return next;
  };
  const insert = (list: readonly ChapterNode[]): ChapterNode[] =>
    list.map((node) => {
      if (node.id === parentId) return { ...node, children: place(node.children ?? []) };
      return node.children ? { ...node, children: insert(node.children) } : node;
    });
  const result = parentId == null ? place(rest) : insert(rest);
  // 沒有任何位置變動就把原樣交回去，呼叫端不必顯示「已移動」。
  return JSON.stringify(siblingOrders(result)) === JSON.stringify(siblingOrders(nodes)) ? [...nodes] : result;
}

export function withoutNodes(
  nodes: readonly ChapterNode[],
  ids: Iterable<string>,
  limit: number = DELETED_LIMIT,
): ChapterNode[] | null {
  const removing = pickSameLevel(nodes, ids);
  if (!removing || removing.length > limit) return null;
  return strip(nodes, new Set(removing.map((node) => node.id)));
}

export function batchImpact(
  nodes: readonly ChapterNode[],
  ids: Iterable<string>,
): { chapters: number; scenes: number; words: number } {
  const total = { chapters: 0, scenes: 0, words: 0 };
  for (const id of orderedByTree(nodes, ids)) {
    const impact = removalImpact(findNode(nodes, id)!);
    total.chapters += impact.chapters;
    total.scenes += impact.scenes;
    total.words += impact.words;
  }
  return total;
}

/** 搬動前各節點的上層與同層位置（依目錄先後順序），給整批復原用。 */
export function placesOf(nodes: readonly ChapterNode[], ids: Iterable<string>): NodePlace[] {
  return orderedByTree(nodes, ids).map((id) => ({ id, ...locateNode(nodes, id)! }));
}

/**
 * 整批刪除的紀錄：每個節點各一筆，全部用「刪除前」的同一份目錄，
 * 前後鄰居才是刪除前的。回傳順序＝目錄順序。
 */
export function deletedRecordsFor(
  nodes: readonly ChapterNode[],
  ids: Iterable<string>,
  deletedAt: number,
  cards?: readonly FileCard[],
): DeletedRecord[] {
  return orderedByTree(nodes, ids).map(
    (id) => deletedFromNode(nodes, id, deletedAt, `del-${deletedAt}-${id}`, cards)!,
  );
}

/**
 * 刪掉一批之後，正在看的那一章（或幕）要不要換地方。
 * 回 null＝不用換；回 { chapterId }＝換到那一章，chapterId 是 null 代表回目錄。
 */
export function redirectAfterDelete(
  before: readonly ChapterNode[],
  after: readonly ChapterNode[],
  viewingId: string,
): { chapterId: string | null } | null {
  const viewing = findNode(before, viewingId);
  if (!viewing || findNode(after, viewingId)) return null;
  const anchorId = viewing.type === 'scene' ? locateNode(before, viewingId)!.parentId : viewingId;
  if (anchorId && findNode(after, anchorId)) return { chapterId: anchorId };
  const chapters = writingOrder(before).filter((node) => node.type === 'file');
  const at = chapters.findIndex((node) => node.id === anchorId);
  const nearby = [...chapters.slice(at + 1), ...chapters.slice(0, Math.max(at, 0)).reverse()];
  return { chapterId: nearby.find((node) => findNode(after, node.id))?.id ?? null };
}

/** 收合著、但裡面有這一層節點的上層 id；展開它們才看得到要勾的列。 */
export function collapsedAbove(nodes: readonly ChapterNode[], level: MultiLevel): string[] {
  return allNodes(nodes)
    .filter((node) => node.expanded === false && selectableIds(node.children ?? [], level).length > 0)
    .map((node) => node.id);
}
