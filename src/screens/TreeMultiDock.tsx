/**
 * WO-162：整理目錄多選的底部整理列、「移到哪裡」清單、刪除確認。
 */
import type { ReactNode } from 'react';
import { FolderIcon } from '../components/Icons';
import {
  MULTI_CHAPTER_FIRST,
  MULTI_CHAPTER_INTO,
  MULTI_CHAPTER_LAST,
  MULTI_CHECKED_NOTE,
  MULTI_END,
  MULTI_LEVEL_LABEL,
  MULTI_LIMIT_HINT,
  MULTI_MOVE,
  MULTI_NO_SCENE_IN_BOOK,
  MULTI_PICK_HINT,
  MULTI_ROOT_FIRST,
  MULTI_ROOT_HEADING,
  MULTI_ROOT_LAST_NOTE,
  MULTI_VOLUME_FIRST,
  MULTI_VOLUME_LAST,
  multiDeleteQuestion,
  multiMoveAfter,
  multiOverLimit,
  multiSelected,
} from '../copy/treeMultiCopy';
import { UNTITLED_CHAPTER } from '../copy/manuscriptVersionCopy';
import { QUICK_IDEA_UNTITLED } from '../copy/quickIdeaCopy';
import {
  TREE_CONFIRM_DELETE,
  TREE_KEEP,
  TREE_MOVE_ROOT,
  TREE_UNDO_HINT,
  deleteConfirmShowsRecoverable,
  deleteRecoverableHint,
  treeDeleteImpact,
} from '../copy/userFacing';
import type { ChapterNode } from '../data/demo';
import { writingOrder } from '../domain/chapterOps';
import { batchImpact, type MoveDestination } from '../domain/chapterMulti';
import { DELETED_LIMIT } from '../domain/chapterVersions';
import { formatInteger } from '../domain/formatNumber';
import type { ScreenMultiLevel } from './useTreeMulti';

const LEVELS: ScreenMultiLevel[] = ['chapter', 'scene'];

export function TreeMultiDock({
  level,
  count,
  hasScenes,
  onLevel,
  onMove,
  onDelete,
  onEnd,
}: {
  level: ScreenMultiLevel;
  count: number;
  hasScenes: boolean;
  onLevel: (level: ScreenMultiLevel) => void;
  onMove: () => void;
  onDelete: () => void;
  onEnd: () => void;
}) {
  const over = count > DELETED_LIMIT;
  return (
    <div className="organize-dock is-multi" data-testid="multi-dock">
      {/* 超過上限用既有的橘色提醒樣式 .rename-warn（WO-101 限定 --warning 的使用處）。 */}
      <p className={over ? 'hint rename-warn' : 'hint'} data-testid="multi-hint">
        {count === 0 ? MULTI_PICK_HINT : over ? multiOverLimit(count, level) : multiSelected(count, level)}
      </p>
      <div className="multi-controls">
        <div className="multi-levels" role="tablist">
          {LEVELS.map((item) => {
            const empty = item === 'scene' && !hasScenes;
            return (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={level === item}
                data-testid={`multi-level-${MULTI_LEVEL_LABEL[item]}`}
                disabled={empty}
                onClick={() => {
                  if (item !== level) onLevel(item);
                }}
              >
                <span>{MULTI_LEVEL_LABEL[item]}</span>
                {empty ? <small>{MULTI_NO_SCENE_IN_BOOK}</small> : null}
              </button>
            );
          })}
        </div>
        <div className="organize-actions multi-actions">
          <button type="button" data-testid="multi-move" disabled={count === 0} onClick={onMove}>
            {MULTI_MOVE}
          </button>
          <button
            type="button"
            className="multi-delete"
            data-testid="multi-delete"
            disabled={count === 0 || over}
            onClick={onDelete}
          >
            {TREE_CONFIRM_DELETE}
          </button>
          <button type="button" data-testid="multi-end" onClick={onEnd}>
            {MULTI_END}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 「移到哪裡」的內容；外框由寫作頁的 Sheet 提供。 */
export function TreeMultiMoveList({
  nodes,
  level,
  checked,
  onPick,
}: {
  nodes: readonly ChapterNode[];
  level: ScreenMultiLevel;
  checked: ReadonlySet<string>;
  onPick: (destination: MoveDestination) => void;
}) {
  function row(key: string, label: string, destination: MoveDestination, extra?: { first?: boolean; note?: string }) {
    const taken = destination.kind === 'after' && checked.has(destination.id);
    const note = taken ? MULTI_CHECKED_NOTE : extra?.note;
    return (
      <button
        key={key}
        type="button"
        className={extra?.first ? 'menu-item is-first' : 'menu-item'}
        disabled={taken}
        onClick={() => onPick(destination)}
      >
        <span>{label}</span>
        {note ? <small>{note}</small> : null}
      </button>
    );
  }
  // 名稱空白時沿用既有的未命名寫法。
  const nameOf = (node: ChapterNode) =>
    node.title.trim() || (node.type === 'file' ? UNTITLED_CHAPTER : QUICK_IDEA_UNTITLED);
  const after = (node: ChapterNode) => row(node.id, multiMoveAfter(nameOf(node)), { kind: 'after', id: node.id });
  const section = (key: string, heading: ReactNode, rows: ReactNode, headingClass = 'multi-move-heading') => (
    <div className="menu-list" role="group" key={key} data-move-section={key}>
      <p className={headingClass}>{heading}</p>
      {rows}
    </div>
  );

  if (level === 'scene') {
    return (
      <div className="multi-move-list">
        {writingOrder(nodes)
          .filter((node) => node.type === 'file')
          .map((chapter) => {
            const scenes = chapter.children ?? [];
            const last: MoveDestination = { kind: 'last-in', parentId: chapter.id };
            return section(
              chapter.id,
              nameOf(chapter),
              scenes.length === 0 ? (
                row('into', MULTI_CHAPTER_INTO, last)
              ) : (
                <>
                  {row('first', MULTI_CHAPTER_FIRST, { kind: 'first-in', parentId: chapter.id }, { first: true })}
                  {row('last', MULTI_CHAPTER_LAST, last)}
                  {scenes.map(after)}
                </>
              ),
            );
          })}
      </div>
    );
  }

  return (
    <div className="multi-move-list">
      {section(
        'root',
        MULTI_ROOT_HEADING,
        <>
          {row('first', MULTI_ROOT_FIRST, { kind: 'first-in', parentId: null }, { first: true })}
          {nodes.filter((node) => node.type === 'file').map(after)}
          {row('last', TREE_MOVE_ROOT, { kind: 'last-in', parentId: null }, { note: MULTI_ROOT_LAST_NOTE })}
        </>,
        'multi-move-heading is-root',
      )}
      {nodes
        .filter((node) => node.type === 'folder')
        .map((volume) =>
          section(
            volume.id,
            <>
              <FolderIcon size={14} />
              {nameOf(volume)}
            </>,
            <>
              {row('first', MULTI_VOLUME_FIRST, { kind: 'first-in', parentId: volume.id }, { first: true })}
              {row('last', MULTI_VOLUME_LAST, { kind: 'last-in', parentId: volume.id })}
              {(volume.children ?? []).map(after)}
            </>,
          ),
        )}
    </div>
  );
}

export function TreeMultiDeleteConfirm({
  nodes,
  level,
  ids,
  archivePersistOk,
  desktop,
  onDelete,
  onKeep,
}: {
  nodes: readonly ChapterNode[];
  level: ScreenMultiLevel;
  ids: readonly string[];
  archivePersistOk: boolean;
  desktop: boolean;
  onDelete: () => void;
  onKeep: () => void;
}) {
  const impact = batchImpact(nodes, ids);
  return (
    <div className="sheet-backdrop" role="presentation" onClick={onKeep}>
      <div className="dialog" role="dialog" data-testid="multi-delete-confirm" onClick={(event) => event.stopPropagation()}>
        <h2>{multiDeleteQuestion(ids.length, level)}</h2>
        {/* 幕數的千分位只在多選這裡補；單個刪除的字串不動。 */}
        <p>
          {treeDeleteImpact(impact.chapters, impact.scenes, formatInteger(impact.words)).replace(
            `${impact.scenes} 幕`,
            `${formatInteger(impact.scenes)} 幕`,
          )}
        </p>
        <p className="hint">{TREE_UNDO_HINT}</p>
        {deleteConfirmShowsRecoverable(archivePersistOk) ? <p className="hint">{deleteRecoverableHint(desktop)}</p> : null}
        <p className="hint">{MULTI_LIMIT_HINT}</p>
        <div className="dialog-actions delete-actions">
          <button type="button" className="button danger" data-testid="multi-delete-yes" onClick={onDelete}>
            {TREE_CONFIRM_DELETE}
          </button>
          <button type="button" className="button secondary keep" data-testid="multi-delete-no" onClick={onKeep}>
            {TREE_KEEP}
          </button>
        </div>
      </div>
    </div>
  );
}
