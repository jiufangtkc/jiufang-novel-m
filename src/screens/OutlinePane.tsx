import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { ChevronIcon, FolderIcon } from '../components/Icons';
import { StatusBadge } from '../components/StatusBadge';
import {
  OUTLINE_EMPTY_SUMMARY,
  OUTLINE_NO_CHAPTERS,
  OUTLINE_OWN_SR,
  OUTLINE_PREVIEW_SR,
  OUTLINE_REGION_ARIA,
  OUTLINE_SUMMARY_FULL,
  OUTLINE_WRITE_SUMMARY,
  outlineEditAria,
  outlineOpenAria,
  outlineToggleAria,
  outlineWords,
} from '../copy/outlineCopy';
import type { ChapterNode } from '../data/demo';
import {
  buildOutlineRows,
  clampSummaryInput,
  createOutlineMemo,
  hasOutlineChapters,
  type OutlineMemo,
  type OutlineRow,
} from '../domain/chapterOutline';

export interface OutlinePaneProps {
  nodes: readonly ChapterNode[];
  /** 點章或幕的標題：進入該節點寫作（與目錄點章同一條路徑）。 */
  onOpenNode: (id: string) => void;
  /** 點卷名：只展開或收合，不進正文。 */
  onToggleVolume: (id: string) => void;
  /** 保存摘要（離開欄位、按 Enter、離開大綱分頁時呼叫）。 */
  onSaveSummary: (id: string, text: string) => void;
}

/**
 * WO-148：大綱檢視。依「卷 → 章 → 幕」與目錄樹順序列出，每個節點有標題、摘要（或開頭預覽）、進度與字數。
 * 這個元件只在大綱分頁開啟時才掛載，所以字數只會在那時計算；並以節點 id 加內容做記憶，不會每次都整棵重算。
 * 不放拖曳把手：調順序仍走「整理目錄」。
 */
export function OutlinePane({ nodes, onOpenNode, onToggleVolume, onSaveSummary }: OutlinePaneProps) {
  const memoRef = useRef<OutlineMemo | null>(null);
  if (!memoRef.current) memoRef.current = createOutlineMemo();
  const rows = useMemo(() => buildOutlineRows(nodes, memoRef.current!), [nodes]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const noChapters = !hasOutlineChapters(nodes);

  return (
    <div className="outline-pane" role="region" aria-label={OUTLINE_REGION_ARIA} data-testid="outline-pane">
      {noChapters ? (
        <p className="outline-empty" data-testid="outline-empty">
          {OUTLINE_NO_CHAPTERS}
        </p>
      ) : null}
      <ul className="outline-list">
        {rows.map((row) => (
          <OutlineRowView
            key={row.id}
            row={row}
            editing={editingId === row.id}
            onOpen={onOpenNode}
            onToggle={onToggleVolume}
            onEdit={setEditingId}
            onSave={onSaveSummary}
            onClose={() => setEditingId((current) => (current === row.id ? null : current))}
          />
        ))}
      </ul>
    </div>
  );
}

export interface OutlineRowViewProps {
  row: OutlineRow;
  editing: boolean;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
  onSave: (id: string, text: string) => void;
  onClose: () => void;
}

/** 單一列。標題與摘要是分開的按鈕，不是整列單一點擊區。（沒有 hook，方便不經瀏覽器直接測。） */
export function OutlineRowView({ row, editing, onOpen, onToggle, onEdit, onSave, onClose }: OutlineRowViewProps) {
  const isVolume = row.type === 'folder';
  const summaryId = `outline-sum-${row.id}`;
  return (
    <li
      className={['outline-row', `type-${row.type}`, editing ? 'is-editing' : ''].filter(Boolean).join(' ')}
      style={{ '--outline-depth': row.depth } as CSSProperties}
      data-outline-id={row.id}
      data-testid={`outline-row-${row.id}`}
    >
      <div className="outline-head">
        {isVolume ? (
          <button
            type="button"
            className="outline-title outline-volume-toggle"
            data-testid={`outline-toggle-${row.id}`}
            aria-expanded={row.expanded}
            aria-label={outlineToggleAria(row.title, row.expanded)}
            onClick={() => onToggle(row.id)}
          >
            <ChevronIcon expanded={row.expanded} size={16} />
            <span className="tree-icon type-folder" aria-hidden="true">
              <FolderIcon size={16} />
            </span>
            <span className="outline-title-text folder-name">{row.title}</span>
          </button>
        ) : (
          <button
            type="button"
            className="outline-title"
            data-testid={`outline-open-${row.id}`}
            aria-label={outlineOpenAria(row.title)}
            onClick={() => onOpen(row.id)}
          >
            <span className="outline-title-text">{row.title}</span>
          </button>
        )}
        {row.progress ? <StatusBadge code={row.progress} /> : null}
        <span className="outline-words" data-testid={`outline-words-${row.id}`}>
          {outlineWords(row.words)}
        </span>
      </div>
      {editing ? (
        <SummaryEditor
          title={row.title}
          initial={row.ownSummary}
          onSave={(text) => onSave(row.id, text)}
          onClose={onClose}
        />
      ) : row.summary.kind === 'empty' ? (
        // 卷沒有摘要時不顯示預覽，只在展開時給一個小字入口；章與幕顯示「還沒寫摘要」。
        isVolume && !row.expanded ? null : (
          <button
            type="button"
            className={isVolume ? 'outline-summary is-empty is-volume-entry' : 'outline-summary is-empty'}
            data-testid={`outline-summary-${row.id}`}
            data-summary-kind="empty"
            aria-label={outlineEditAria(row.title)}
            onClick={() => onEdit(row.id)}
          >
            {isVolume ? null : <span className="outline-empty-text">{OUTLINE_EMPTY_SUMMARY}</span>}
            <span className="outline-write-hint">{OUTLINE_WRITE_SUMMARY}</span>
          </button>
        )
      ) : (
        <button
          type="button"
          className={row.summary.kind === 'own' ? 'outline-summary is-own' : 'outline-summary is-preview'}
          data-testid={`outline-summary-${row.id}`}
          data-summary-kind={row.summary.kind}
          aria-label={outlineEditAria(row.title)}
          aria-describedby={summaryId}
          onClick={() => onEdit(row.id)}
        >
          <span id={summaryId} className="outline-summary-text">
            <span className="sr-only">{row.summary.kind === 'own' ? OUTLINE_OWN_SR : OUTLINE_PREVIEW_SR}</span>
            {row.summary.text}
          </span>
        </button>
      )}
    </li>
  );
}

export interface SummaryEditorProps {
  title: string;
  initial: string;
  /** 寫入摘要（只存資料，不動畫面狀態；離開大綱分頁時也會呼叫）。 */
  onSave: (text: string) => void;
  /** 結束編輯。 */
  onClose: () => void;
}

/** 就地編輯：Enter 或離開欄位就保存；Esc 放棄這次修改；離開大綱分頁前若還沒保存會先保存。 */
export function SummaryEditor({ title, initial, onSave, onClose }: SummaryEditorProps) {
  const [draft, setDraft] = useState(initial);
  const [full, setFull] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const draftRef = useRef(initial);
  const composing = useRef(false);
  const beforeCompose = useRef(initial);
  const doneRef = useRef(false);
  const saveRef = useRef(onSave);
  const closeRef = useRef(onClose);
  saveRef.current = onSave;
  closeRef.current = onClose;

  function setBoth(text: string) {
    draftRef.current = text;
    setDraft(text);
  }

  function finish(save: boolean) {
    if (doneRef.current) return;
    doneRef.current = true;
    if (save) saveRef.current(draftRef.current);
    closeRef.current();
  }

  // 進入編輯就取得焦點（在點擊的同一個手勢裡，手機才會跳出鍵盤），游標放在最後。
  useLayoutEffect(() => {
    doneRef.current = false;
    const input = inputRef.current;
    if (input) {
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
    }
    return () => {
      // 離開大綱分頁（元件被拿掉）時，還沒保存的輸入先保存。
      if (!doneRef.current) {
        doneRef.current = true;
        saveRef.current(draftRef.current);
      }
    };
  }, []);

  // 手機直拿：鍵盤升起後，確認正在改的那一行還看得到。
  useEffect(() => {
    const keepVisible = () => inputRef.current?.scrollIntoView({ block: 'nearest' });
    const timer = window.setTimeout(keepVisible, 250);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', keepVisible);
    return () => {
      window.clearTimeout(timer);
      viewport?.removeEventListener('resize', keepVisible);
    };
  }, []);

  function onKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && !composing.current) {
      event.preventDefault();
      finish(true);
    }
  }

  return (
    <div className="outline-editor">
      <textarea
        ref={inputRef}
        className="outline-input"
        data-testid="outline-summary-input"
        aria-label={outlineEditAria(title)}
        rows={2}
        enterKeyHint="done"
        value={draft}
        onChange={(event) => {
          const value = event.target.value;
          if (composing.current) {
            // 輸入法組字中先照收，組字結束再判斷上限。
            setBoth(value);
            return;
          }
          const result = clampSummaryInput(draftRef.current, value, initial);
          setFull(result.rejected);
          setBoth(result.text);
        }}
        onCompositionStart={() => {
          composing.current = true;
          beforeCompose.current = draftRef.current;
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          const result = clampSummaryInput(beforeCompose.current, event.currentTarget.value, initial);
          setFull(result.rejected);
          setBoth(result.text);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => finish(true)}
      />
      {full ? (
        <p className="outline-limit" role="status" data-testid="outline-limit-hint">
          {OUTLINE_SUMMARY_FULL}
        </p>
      ) : null}
    </div>
  );
}
