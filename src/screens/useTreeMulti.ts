import { useState } from 'react';
import type { ChapterNode } from '../data/demo';
import { childIdsOf, orderedByTree, selectableIds, type MultiLevel } from '../domain/chapterMulti';
import type { TreeMultiProps } from './ChapterTree';

/** WO-162：整理模式的多選狀態。目前畫面只開放章、幕。 */
export type ScreenMultiLevel = Exclude<MultiLevel, 'volume'>;

export function useTreeMulti(nodes: readonly ChapterNode[]) {
  const [active, setActive] = useState(false);
  const [level, setLevelState] = useState<ScreenMultiLevel>('chapter');
  const [raw, setRaw] = useState<ReadonlySet<string>>(new Set());
  const [sheet, setSheet] = useState<'move' | 'delete' | null>(null);

  // 別處刪掉的節點自動濾掉；順序照目錄。
  const ids = orderedByTree(nodes, raw);
  const checked: ReadonlySet<string> = new Set(ids);

  function clear() {
    setRaw(new Set());
    setSheet(null);
  }
  function reset(next: boolean) {
    setActive(next);
    setLevelState('chapter');
    clear();
  }

  const treeProps: TreeMultiProps = {
    level,
    checked,
    onToggle: (id) => {
      const next = new Set(checked);
      if (!next.delete(id)) next.add(id);
      setRaw(next);
    },
    onToggleGroup: (parentId) => {
      const children = childIdsOf(nodes, parentId, level);
      const all = children.every((id) => checked.has(id));
      const next = new Set(checked);
      for (const id of children) {
        if (all) next.delete(id);
        else next.add(id);
      }
      setRaw(next);
    },
    groupState: (parentId) => {
      const children = childIdsOf(nodes, parentId, level);
      return { checked: children.filter((id) => checked.has(id)).length, total: children.length };
    },
  };

  return {
    active,
    level,
    ids,
    sheet,
    treeProps,
    hasScenes: selectableIds(nodes, 'scene').length > 0,
    enter: () => reset(true),
    exit: () => reset(false),
    clear,
    openSheet: setSheet,
    setLevel: (next: ScreenMultiLevel) => {
      setLevelState(next);
      clear();
    },
  };
}
