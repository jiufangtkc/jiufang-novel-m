import { useEffect, type ReactNode } from 'react';
import { TRASH_SHEET_TITLE } from '../copy/trashCopy';
import { VERSION_SHEET_TITLE } from '../copy/manuscriptVersionCopy';
import { DELETED_CARDS_TITLE } from '../copy/cardEditCopy';
import { TREE_FIND_DELETED, TREE_FIND_VERSION } from '../copy/userFacing';
import {
  RECOVER_BACK,
  RECOVER_CLOSE_LABEL,
  RECOVER_TAB_DELETED,
  RECOVER_TAB_VERSIONS,
  RECOVER_TITLE,
} from '../copy/recoverCopy';
import { formatInteger } from '../domain/formatNumber';
import type { LayoutMode } from '../layout';
import './recoverSheet.css';

/**
 * WO-167：「找回」共用外殼。只管入口與切換，各清單的還原、丟掉、復原都在原本的地方。
 */
export type RecoverListId = 'trash' | 'chapters' | 'cards' | 'manual' | 'auto';
export type RecoverTab = 'deleted' | 'versions';

/** 寫作頁交給正文的開關：目前停在哪張清單，以及開、回總頁、關。 */
export interface RecoverControl {
  list: RecoverListId | null;
  focusNote: boolean;
  /** 「找回」整個還開著（含停在總頁）；整個關掉才算結束，待復原的東西留到這時才清。 */
  active: boolean;
  /** 總頁上放「復原」條的位置；停在總頁時，清單把還在倒數的復原條畫在這裡。 */
  undoHost: HTMLElement | null;
  open: (list: RecoverListId | null, focusNote?: boolean) => void;
  back: () => void;
  close: () => void;
}

export const RECOVER_LIST_TITLES: Record<RecoverListId, string> = {
  trash: TRASH_SHEET_TITLE,
  chapters: TREE_FIND_DELETED,
  cards: DELETED_CARDS_TITLE,
  manual: VERSION_SHEET_TITLE,
  auto: TREE_FIND_VERSION,
};

const DELETED_LISTS: readonly RecoverListId[] = ['trash', 'chapters', 'cards'];
const VERSION_LISTS: readonly RecoverListId[] = ['manual', 'auto'];

export function recoverTabOf(list: RecoverListId): RecoverTab {
  return VERSION_LISTS.includes(list) ? 'versions' : 'deleted';
}

/** 傳入的筆數就是「這個入口做得到的清單」；沒給的清單整列不顯示。 */
export type RecoverCounts = Partial<Record<RecoverListId, number>>;

export function recoverLists(tab: RecoverTab, counts: RecoverCounts): RecoverListId[] {
  return (tab === 'deleted' ? DELETED_LISTS : VERSION_LISTS).filter((id) => counts[id] !== undefined);
}

export function RecoverBackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="recover-back" data-testid="recover-back" onClick={onBack}>
      {RECOVER_BACK}
    </button>
  );
}

export function RecoverSheet({
  title = RECOVER_TITLE,
  testId = 'recover-sheet',
  layoutMode,
  onBack,
  onClose,
  children,
}: {
  title?: string;
  testId?: string;
  layoutMode: LayoutMode;
  /** 有給才顯示「‹ 找回」（清單畫面用）。 */
  onBack?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (layoutMode !== 'medium' && layoutMode !== 'wide') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layoutMode, onClose]);

  return (
    <div className="sheet-backdrop recover-backdrop" role="presentation" onClick={onClose}>
      <div
        className="sheet recover-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recover-sheet-title"
        data-testid={testId}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="recover-header">
          <h2 id="recover-sheet-title">{title}</h2>
          <button type="button" className="recover-close" data-testid="recover-close" onClick={onClose}>
            {RECOVER_CLOSE_LABEL}
          </button>
        </header>
        {onBack ? <RecoverBackButton onBack={onBack} /> : null}
        <div className="recover-body">{children}</div>
      </div>
    </div>
  );
}

/** 總頁內容：分頁與各列。沒有任何舊版本可看的入口，不出現「舊版本」分頁。 */
export function RecoverHub({
  tab,
  counts,
  onTab,
  onPick,
  undoHostRef,
}: {
  undoHostRef?: (node: HTMLDivElement | null) => void;
  tab: RecoverTab;
  counts: RecoverCounts;
  onTab: (tab: RecoverTab) => void;
  onPick: (list: RecoverListId) => void;
}) {
  const hasVersions = recoverLists('versions', counts).length > 0;
  const shown: RecoverTab = hasVersions ? tab : 'deleted';
  const tabs: Array<[RecoverTab, string]> = [['deleted', RECOVER_TAB_DELETED]];
  if (hasVersions) tabs.push(['versions', RECOVER_TAB_VERSIONS]);

  return (
    <>
      <div className="recover-tabs" role="tablist" aria-label={RECOVER_TITLE}>
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="recover-tab"
            aria-selected={shown === id}
            data-testid={`recover-tab-${id}`}
            onClick={() => onTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div ref={undoHostRef} className="recover-undo-host" />
      <div className="recover-rows" role="tabpanel">
        {recoverLists(shown, counts).map((id) => (
          <button
            key={id}
            type="button"
            className="recover-row"
            data-testid={`recover-row-${id}`}
            onClick={() => onPick(id)}
          >
            <span>{RECOVER_LIST_TITLES[id]}</span>
            <span className="recover-count">{formatInteger(counts[id] ?? 0)}</span>
          </button>
        ))}
      </div>
    </>
  );
}
