import { findNode, updateNode, type ChapterNode } from '../data/demo';
import { appendRecovered, insertNode, moveNode, renameNode, withoutNode } from './chapterOps';

/** 復原只記載這一動，不把整本目錄蓋回去。 */
export type StructureChange =
  | { kind: 'move'; id: string; parentId: string | null; index: number }
  | { kind: 'add'; id: string }
  | { kind: 'rename'; id: string; title: string }
  | { kind: 'progress'; id: string; progress: ChapterNode['progress'] }
  /** WO-162：整批移動。items 依搬動前的目錄先後順序。 */
  | { kind: 'move-many'; items: { id: string; parentId: string | null; index: number }[] };

export function nodesAfterStructureUndo(
  current: readonly ChapterNode[],
  change: StructureChange,
): ChapterNode[] {
  if (change.kind === 'move-many') return nodesBeforeMoveMany(current, change.items);
  if (change.kind === 'move') {
    return moveNode(current, change.id, change.parentId, change.index) ?? [...current];
  }
  if (change.kind === 'add') return withoutNode(current, change.id) ?? [...current];
  if (change.kind === 'rename') return renameNode(current, change.id, change.title) ?? [...current];
  if (!findNode(current, change.id)) return [...current];
  return updateNode(current, change.id, (item) => ({ ...item, progress: change.progress }));
}

/** 先全部拿出來，再照原順序放回原上層與位置；原上層不在了就退到最後面，不丟東西。 */
function nodesBeforeMoveMany(
  current: readonly ChapterNode[],
  items: readonly { id: string; parentId: string | null; index: number }[],
): ChapterNode[] {
  const moved = items.flatMap((item) => {
    const node = findNode(current, item.id);
    return node ? [{ ...item, node }] : [];
  });
  let nodes: ChapterNode[] = [...current];
  for (const item of moved) nodes = withoutNode(nodes, item.id) ?? nodes;
  for (const item of moved) {
    nodes = insertNode(nodes, item.parentId, item.index, item.node) ?? appendRecovered(nodes, item.node);
  }
  return nodes;
}
