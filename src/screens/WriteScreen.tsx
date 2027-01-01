import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { ManuscriptNotFound } from '../components/ManuscriptNotFound';
import { useNavigate, useParams } from 'react-router-dom';
import { formatInteger } from '../domain/formatNumber';
import { formatCalendarDateFromDate } from '../domain/formatCalendarDate';
import { formatClockTime } from '../domain/saveClock';
import {
  canMoveBy,
  expandToNode,
  insertBelowAnchor,
  insertSceneBelow,
  locateNode,
  moveBy,
  moveChapterToVolume,
  moveNode,
  placeRecovered,
  removalImpact,
  renameNode,
  resolveDrop,
  discardFreshChapter,
  neighborChapterId,
  withoutNode,
  writingOrder,
} from '../domain/chapterOps';
import { writePath } from '../domain/openManuscript';
import { titleForNewChapter } from '../domain/chapterTitle';
import { nodesAfterStructureUndo, type StructureChange } from '../domain/structureUndo';
import { nodesAfterDeleteUndo } from '../domain/undoDelete';
import {
  archiveDeletion,
  deletedFromNode,
  nodeAfterVersionRestore,
  versionFromNode,
  versionsForNode,
  withVersion,
  type ChapterVersion,
  type DeletedRecord,
} from '../domain/chapterVersions';
import {
  collapsedAbove,
  deletedRecordsFor,
  moveNodesTo,
  placesOf,
  redirectAfterDelete,
  withoutNodes,
  type MoveDestination,
} from '../domain/chapterMulti';
import { MULTI_ENTER, MULTI_MOVE_TITLE, multiDeletedToast, multiMovedToast } from '../copy/treeMultiCopy';
import { TreeMultiDeleteConfirm, TreeMultiDock, TreeMultiMoveList } from './TreeMultiDock';
import { useTreeMulti, type ScreenMultiLevel } from './useTreeMulti';
import { createScene } from '../domain/outline';
import { PROGRESS_ORDER, progressLabel } from '../domain/labels';
import { findNode, updateNode, type ChapterNode, type DemoProject } from '../data/demo';
import { flushLiveDraftNow, readLiveDraftFromEditor } from '../editor/liveDraft';
import {
  CARDS_PANEL_ARIA,
  LOGLINE_EMPTY,
  LOGLINE_READ,
  CHAPTER_NOT_FOUND,
  CLOSE_CHAPTER_TREE_ARIA,
  OPEN_CHAPTER_TREE_ARIA,
  TREE_ADD_CHAPTER,
  TREE_ADD_CHAPTER_BELOW,
  TREE_ADD_SCENE,
  TREE_ADD_SCENE_BELOW,
  TREE_ADD_VOLUME,
  TREE_CANCEL,
  TREE_CONFIRM_DELETE,
  TREE_DELETE_CHAPTER,
  TREE_DELETE_SCENE,
  TREE_DELETE_VOLUME,
  TREE_DONE,
  TREE_DRAG_HINT,
  TREE_NAME_NEW_CHAPTER,
  TREE_NAME_NEW_SCENE,
  TREE_START_WRITING,
  deleteConfirmShowsRecoverable,
  deleteRecoverableHint,
  desktopMoveDownShortcut,
  desktopMoveUpShortcut,
  treeDesktopHint,
  contentAfterVersionRestore,
  TREE_EMPTY_NAME,
  TREE_FIND_DELETED,
  TREE_FIND_VERSION,
  TREE_PUT_BACK,
  TREE_PUT_END,
  TREE_RESTORE_VERSION,
  TREE_VERSION_EMPTY,
  TREE_VERSION_PREVIEW,
  TREE_VERSION_READONLY,
  TREE_KEEP,
  TREE_KIND_CHAPTER,
  TREE_KIND_SCENE,
  TREE_KIND_VOLUME,
  TREE_MORE,
  TREE_MOVE_DOWN,
  TREE_MOVE_ROOT,
  TREE_MOVE_UP,
  TREE_MOVE_VOLUME,
  TREE_NEW_VOLUME,
  TREE_ORGANIZE,
  TREE_PROGRESS,
  TREE_RENAME,
  TREE_SAVE_NAME,
  TREE_UNDO,
  TREE_UNDO_HINT,
  treeAddedToast,
  treeDeletedToast,
  treeDeleteImpact,
  treeDeleteQuestion,
  treeMoreSummary,
  versionRowLabel,
  treeMovedToast,
  treeSelectedHint,
} from '../copy/userFacing';
import { BookOutlineIcon, CloseIcon, ListTreeIcon } from '../components/Icons';
import { OUTLINE_ORGANIZE, OUTLINE_TAB } from '../copy/outlineCopy';
import { OutlinePane } from './OutlinePane';
import {
  isTreeVisible,
  loadTreeTab,
  saveTreeTab,
  sessionStoreOrNull,
  shouldCloseOverlayOnChapterChange,
  shouldMountOutline,
  tabAfterSearchLeft,
  type LeftTab,
} from './treeTab';
import { BookSearchPanel } from '../components/BookSearchPanel';
import { SearchIcon } from '../components/BookSearchPanelParts';
import { useBookSearch } from '../components/BookSearchPanelState';
import { BOOK_SEARCH_TAB_SEARCH, BOOK_SEARCH_TAB_TREE, BOOK_SEARCH_TITLE } from '../copy/bookSearchCopy';
import { WritingCardsDrawer, type CardJumpTarget } from '../components/WritingCardsDrawer';
import { useLayout } from '../layout';
import {
  getProjectCards,
  getProjectChapterVersions,
  getProjectTrash,
  planBookImportUndo,
  useProject,
  useSample,
} from '../state/sampleStore';
import { aliveNearId, markWriteChapterOpen, readWritePlace } from '../state/navMemory';
import { getCardEditSnapshot, subscribeCardEdit } from '../state/writingCardEditSession';
import { BookTitleButton, InlineBookTitle, useBookRename } from './bookTitleUi';
import { ChapterTree } from './ChapterTree';
import { volumeStillExists } from './treeInlineAdd';
import { EditorPane } from './EditorPane';
import { TreeResizeHandle } from './TreeResizeHandle';
import { useTreeSidebarWidth } from './useTreeSidebarWidth';
import {
  RECOVER_LIST_TITLES,
  RecoverHub,
  RecoverSheet,
  recoverTabOf,
  type RecoverCounts,
  type RecoverListId,
  type RecoverTab,
} from '../components/RecoverSheet';
import { DeletedCardsList } from '../components/DeletedCardsList';
import { readWritingCardsData } from '../components/writingCardsData';
import { getDeviceName, restoredCardToast } from '../copy/cardEditCopy';
import { versionsForChapter } from '../domain/manuscriptVersions';
import type { DeletedCardRecord } from '../domain/cardArchive';
import { focusTitleInput } from './titleCaret';
import { loadTreePlace, saveTreePlace, scrollTopForRow, treePlaceOf, type TreePlace } from './treeScroll';
import { reduceDrag, type DragState } from './dragSession';
import { useBookArchive } from './useBookArchive';
import { countWords } from '../domain/wordCount';
import { useBookImport } from './useBookImport';
import { BOOK_IMPORT_UNDO, BOOK_IMPORT_VIEW, IMPORT_TEXT_WORKING } from '../copy/userFacing';

/** WO-170：找不到稿子時 useBookImport 的占位（hook 必須在提早 return 之前呼叫）。 */
const EMPTY_IMPORT_PROJECT: DemoProject = { id: '', title: '', updatedLabel: '', bookGoal: 0, nodes: [] };

type UndoBar = {
  text: string;
  token: number;
  deleted?: DeletedRecord;
  structure?: StructureChange;
  /** WO-162：整批刪除的紀錄（依目錄順序）。 */
  deletedMany?: DeletedRecord[];
  /** WO-162：多選的提示列浮在目錄最下面，不另佔一列。 */
  floating?: boolean;
};
type RenameIntent = 'stay' | 'write';
type MenuKind = 'short' | 'full' | 'more' | 'progress' | 'volume';

function useDesktop(): boolean {
  const { isAtLeastMedium } = useLayout();
  return isAtLeastMedium;
}

export function WriteScreen() {
  const { projectId = '', chapterId } = useParams();
  const navigate = useNavigate();
  const project = useProject(projectId);
  const { state, actions } = useSample();
  const { archive, update: updateArchive, archivePersistOk } = useBookArchive(projectId);
  const { mode: layoutMode, sidePanels, closePanel, openPanel, focusMode, pointer, panelOverlay, setHasBody } = useLayout();
  const desktop = useDesktop();
  const showKeyboardHints = desktop && pointer !== 'touch';
  // WO-64：寬版編輯卡片時右欄放寬；iPad（觸控）橫拿時把目錄收起，編輯完再還原
  const cardEditing = useSyncExternalStore(subscribeCardEdit, getCardEditSnapshot, getCardEditSnapshot).editing;
  const treeClosedForCardEdit = useRef(false);
  useEffect(() => {
    if (layoutMode !== 'wide') return;
    if (cardEditing) {
      if (pointer === 'touch' && sidePanels.left) {
        treeClosedForCardEdit.current = true;
        closePanel('left');
      }
    } else if (treeClosedForCardEdit.current) {
      treeClosedForCardEdit.current = false;
      openPanel('left');
    }
    // 只在開始或結束編輯時動目錄
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardEditing, layoutMode]);
  // WO-94：尚未選章時沒有正文要保住 36 字，目錄不因寬度不足被收起；選章後回到容量規則
  useLayoutEffect(() => {
    setHasBody(Boolean(chapterId));
    return () => setHasBody(true);
  }, [chapterId, setHasBody]);
  // 目錄若是浮在正文上暫時打開的，選好章就收起來，讓出整個正文
  // WO-148：只有「真的換章」才收；重新掛載（例如從檔案頁回來）第一次執行前後章相同，不收。
  const previousChapterRef = useRef(chapterId);
  // WO-162：整批刪掉正在看的章而跳章時，目錄留著，「復原」才按得到。
  const keepTreeOpenRef = useRef(false);
  useEffect(() => {
    const previous = previousChapterRef.current;
    previousChapterRef.current = chapterId;
    const keepTreeOpen = keepTreeOpenRef.current;
    keepTreeOpenRef.current = false;
    if (shouldCloseOverlayOnChapterChange(previous, chapterId, panelOverlay === 'left') && !keepTreeOpen) closePanel('left');
    // 只在換章時處理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId]);
  // WO-122：排版復原快照留到關掉提示、按下復原、下一次有效排版、或離開這本稿子為止；
  // 切到統計／檔案／卡片再回來、換章都不清。換稿子由 sampleStore 的 reduce 清除。
  const rename = useBookRename(project);
  // WO-65：從別的分頁回來時右欄原本就開著：卡片若有暫存只顯示提示，游標與鍵盤先回正文
  const rightPanelOpenAtEntry = useRef(sidePanels.right);
  useEffect(() => {
    if (!sidePanels.right) rightPanelOpenAtEntry.current = false;
  }, [sidePanels.right]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef<ChapterNode[]>(project?.nodes ?? []);
  const [organizing, setOrganizing] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const multi = useTreeMulti(project?.nodes ?? []);
  const [menu, setMenu] = useState<{ id: string; kind: MenuKind } | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [inlineId, setInlineId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoBar | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [nameError, setNameError] = useState(false);
  const [renameIntent, setRenameIntent] = useState<RenameIntent>('stay');
  // WO-167：「找回」。list 為 null 是總頁；chapterId 是「舊版本」頁看的那一章，沒有目前章的入口為 null。
  const [recoverAt, setRecoverAt] = useState<{
    list: RecoverListId | null;
    tab: RecoverTab;
    chapterId: string | null;
    focusNote: boolean;
  } | null>(null);
  const [recoverUndoHost, setRecoverUndoHost] = useState<HTMLElement | null>(null);
  const [preview, setPreview] = useState<ChapterVersion | null>(null);
  const restoringCardIdsRef = useRef(new Set<string>());
  const [editorEpoch, setEditorEpoch] = useState(0);
  // WO-170：書內匯入。單篇合併改了正文，要讓正文框重新載入。
  const bookImport = useBookImport({
    project: project ?? EMPTY_IMPORT_PROJECT,
    beforeCommit: () => flushLiveDraftNow(),
    onContentChanged: () => setEditorEpoch((epoch) => epoch + 1),
  });
  const [freshChapterId, setFreshChapterId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(chapterId ?? null);
  const [cardJumpTarget, setCardJumpTarget] = useState<CardJumpTarget | null>(null);
  const cardJumpSeqRef = useRef(0);
  const handleJumpToCard = ({ categoryId, cardId }: { categoryId: string; cardId: string }) => {
    cardJumpSeqRef.current += 1;
    setCardJumpTarget({ categoryId, cardId, seq: cardJumpSeqRef.current });
  };
  const clearCardJump = () => setCardJumpTarget(null);
  const pendingScroll = useRef<string | null>(null);
  const restoredKey = useRef<string | null>(null);
  const dragSession = useRef<DragState>({ dragId: null, drop: null });
  const undoAction = useRef<(() => void) | null>(null);
  const restoringDeletedIdsRef = useRef(new Set<string>());
  nodesRef.current = project?.nodes ?? [];
  // WO-63：全書搜尋。放在寫作頁，換章不會不見；離開寫作頁就一起清掉。
  // WO-148：目錄區塊現在看不看得到（依既有版面規則：手機直拿選章後被正文取代；
  // 橫拿與中等沒選章時是整頁、選章後是抽屜；寬版看左欄開關）。
  const treeVisible = isTreeVisible(layoutMode, Boolean(chapterId), sidePanels.left);
  const search = useBookSearch(project, chapterId, treeVisible);
  const searchInLeft = search.open && search.side === 'left';

  const showOrganize = organizing;
  const treeWidth = useTreeSidebarWidth({ hasBody: Boolean(chapterId), cardEditing });

  // WO-148：左側目錄區塊停在「目錄」還是「大綱」。記在 sessionStorage，從正文返回時不會掉回錯誤的分頁。
  const [tabState, setTabState] = useState<{ projectId: string; tab: LeftTab }>(() => ({
    projectId,
    tab: loadTreeTab(sessionStoreOrNull(), projectId),
  }));
  const leftTab: LeftTab =
    tabState.projectId === projectId ? tabState.tab : loadTreeTab(sessionStoreOrNull(), projectId);
  // 從大綱按「整理目錄」進來的，整理完要回到大綱。
  const [organizeFromOutline, setOrganizeFromOutline] = useState(false);
  // 大綱只在目錄區塊真的看得到時才掛載（不是隱藏）：目錄收起、被正文取代時整個卸載，不再算字數與預覽。
  // 記住的分頁（leftTab）不因此改變。
  const showOutline = shouldMountOutline({ treeVisible, organizing: showOrganize, searchInLeft, tab: leftTab });
  const shownTab: LeftTab = searchInLeft ? 'search' : leftTab === 'outline' ? 'outline' : 'tree';
  // 回到目錄區塊（或重新掛載大綱）時，先把正文還沒送出的字交出去，大綱才是最新的。
  useEffect(() => {
    if (showOutline) flushLiveDraftNow();
  }, [showOutline]);
  // 記住的分頁是「搜尋」：回到寫作頁時（例如從檔案頁回來）目錄區塊停在搜尋，輸入欄是空的。只還原一次。
  const searchRestored = useRef(false);
  useEffect(() => {
    if (searchRestored.current || !treeVisible) return;
    searchRestored.current = true;
    if (leftTab === 'search' && !search.open) search.openSearchInTree();
    // 只在第一次看得到目錄時還原
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeVisible]);
  // 目錄區塊裡的搜尋不再顯示（點結果進正文、換成目錄／大綱分頁、目錄被收起）後，記憶改回目錄；
  // 沒顯示過（重新掛載、還原前）不動記憶。
  const searchWasInLeft = useRef(false);
  useEffect(() => {
    const next = tabAfterSearchLeft(leftTab, searchWasInLeft.current, searchInLeft);
    searchWasInLeft.current = searchInLeft;
    if (next !== leftTab) chooseLeftTab(next);
    // 只看搜尋是否顯示在目錄區塊
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInLeft]);
  function openRecover(list: RecoverListId | null, forChapterId: string | null, focusNote = false) {
    setPreview(null);
    setRecoverAt({ list, tab: list ? recoverTabOf(list) : 'deleted', chapterId: forChapterId, focusNote });
  }
  function showRecoverList(list: RecoverListId | null) {
    setRecoverAt((current) => (current ? { ...current, list, focusNote: false } : current));
  }
  function closeRecover() {
    setRecoverAt(null);
    setPreview(null);
  }

  function chooseLeftTab(tab: LeftTab, persist = true) {
    setTabState({ projectId, tab });
    if (persist) saveTreeTab(sessionStoreOrNull(), projectId, tab);
  }

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 10000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  useEffect(() => {
    setMenu(null);
    closeRecover();
  }, [chapterId]);

  useEffect(() => {
    if (focusMode) closeRecover();
  }, [focusMode]);

  useLayoutEffect(() => {
    if (!project) return;
    if (chapterId) {
      restoredKey.current = null;
      return;
    }
    const token = `${project.id}:tree`;
    if (restoredKey.current === token) return;
    const place = loadTreePlace(window.sessionStorage, project.id);
    if (!place) {
      restoredKey.current = token;
      return;
    }
    const alive = findNode(project.nodes, place.nodeId) ? place.nodeId : place.prevId;
    if (!alive || !findNode(project.nodes, alive)) {
      restoredKey.current = token;
      return;
    }
    const expanded = expandToNode(project.nodes, alive);
    if (JSON.stringify(expanded) !== JSON.stringify(project.nodes)) {
      actions.setNodes(project.id, expanded);
      return;
    }
    const pane = scrollRef.current;
    const row = pane?.querySelector<HTMLElement>(`[data-node-id="${alive}"]`);
    if (pane && row) pane.scrollTop = scrollTopForRow(row.offsetTop, place.offset);
    setHighlightId(alive);
    restoredKey.current = token;
  }, [chapterId, project, actions]);

  // WO-65：若是因為記住的那一章被刪了才回到目錄，就打開目錄、停在仍存在的附近項目，不停在失效的正文。
  // （手機直拿要經過目錄頁才看得到分頁，所以只是經過目錄頁不改記住的那一章。）
  const nearHandledKey = useRef<string | null>(null);
  const [deletedPanelOpenKey, setDeletedPanelOpenKey] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!project || chapterId) {
      nearHandledKey.current = null;
      return;
    }
    const token = `${project.id}:near`;
    if (nearHandledKey.current === token) return;
    const place = readWritePlace(project.id);
    if (!place || !place.chapterOpen || findNode(project.nodes, place.chapterId)) {
      nearHandledKey.current = token;
      return;
    }
    const near = aliveNearId(project.nodes, place);
    if (near) {
      const expanded = expandToNode(project.nodes, near);
      if (JSON.stringify(expanded) !== JSON.stringify(project.nodes)) {
        actions.setNodes(project.id, expanded);
        return;
      }
      const row = scrollRef.current?.querySelector<HTMLElement>(`[data-node-id="${near}"]`);
      row?.scrollIntoView({ block: 'center' });
      setHighlightId(near);
    }
    if (layoutMode !== 'phone-portrait' && !sidePanels.left) setDeletedPanelOpenKey(token);
    nearHandledKey.current = token;
    markWriteChapterOpen(project.id, false);
  }, [chapterId, project, actions, layoutMode, sidePanels.left]);
  useEffect(() => {
    if (!deletedPanelOpenKey) return;
    setDeletedPanelOpenKey(null);
    openPanel('left');
  }, [deletedPanelOpenKey, openPanel]);

  useLayoutEffect(() => {
    const id = pendingScroll.current;
    if (!id || !scrollRef.current) return;
    const row = scrollRef.current.querySelector<HTMLElement>(`[data-node-id="${id}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    pendingScroll.current = null;
  });

  useEffect(() => {
    if (!draggingId || !project) return;
    dragSession.current = reduceDrag({ dragId: null, drop: null }, { type: 'start', id: draggingId }).state;
    const move = (event: PointerEvent) => {
      const pane = scrollRef.current;
      if (!pane) return;
      const rect = pane.getBoundingClientRect();
      if (event.clientY < rect.top + 56) pane.scrollTop -= 16;
      if (event.clientY > rect.bottom - 56) pane.scrollTop += 16;
      const rows = [...pane.querySelectorAll<HTMLElement>('[data-node-id]')];
      const hit = rows.find((row) => {
        const box = row.getBoundingClientRect();
        return event.clientY >= box.top && event.clientY <= box.bottom;
      });
      if (!hit?.dataset.nodeId) return;
      const box = hit.getBoundingClientRect();
      const step = reduceDrag(dragSession.current, {
        type: 'hover',
        drop: { id: hit.dataset.nodeId, after: event.clientY > box.top + box.height / 2 },
      });
      dragSession.current = step.state;
      setDrop(step.state.drop);
    };
    const finish = (type: 'pointerup' | 'pointercancel' | 'lostpointercapture') => {
      const step = reduceDrag(dragSession.current, { type });
      dragSession.current = step.state;
      setDraggingId(step.state.dragId);
      setDrop(step.state.drop);
      if (!step.move) return;
      const nodes = nodesRef.current;
      const target = resolveDrop(nodes, step.move.dragId, step.move.drop.id, step.move.drop.after);
      if (!target) return;
      const next = moveNode(nodes, step.move.dragId, target.parentId, target.index);
      if (!next || JSON.stringify(next) === JSON.stringify(nodes)) return;
      const title = findNode(nodes, step.move.dragId)?.title ?? '';
      const location = locateNode(nodes, step.move.dragId);
      setUndo({
        text: treeMovedToast(title),
        token: Date.now(),
        structure: location
          ? { kind: 'move', id: step.move.dragId, parentId: location.parentId, index: location.index }
          : undefined,
      });
      actions.setNodes(project.id, next);
      pendingScroll.current = step.move.dragId;
    };
    const onUp = () => finish('pointerup');
    const onCancel = () => finish('pointercancel');
    const onLost = () => finish('lostpointercapture');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('lostpointercapture', onLost, true);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('lostpointercapture', onLost, true);
    };
  }, [draggingId, actions, project]);

  useEffect(() => {
    if (!desktop || !project) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if ((event.key === 'z' || event.key === 'Z') && (event.ctrlKey || event.metaKey) && undoAction.current) {
        event.preventDefault();
        undoAction.current();
        return;
      }
      if (multi.active) return;
      // WO-124：復原照常；焦點在目錄內的新增按鈕時，才不拿節點快捷鍵（F2、Delete、Alt+方向）去動別的節點。
      if (target instanceof Element && target.closest('.tree-inline-add')) return;
      const id = pickedId ?? highlightId;
      if (!id) return;
      if (event.key === 'F2') {
        event.preventDefault();
        setInlineId(id);
      } else if (event.key === 'Delete') {
        event.preventDefault();
        requestDelete(id);
      } else if (event.altKey && event.key === 'ArrowUp') {
        event.preventDefault();
        shift(id, -1);
      } else if (event.altKey && event.key === 'ArrowDown') {
        event.preventDefault();
        shift(id, 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!project) return <ManuscriptNotFound />;
  const book = project;
  const storyButton = (
    <button
      type="button"
      className="book-logline-preview"
      aria-label={rename.logline ? LOGLINE_READ : LOGLINE_EMPTY}
      onClick={() => rename.open(desktop ? 'center' : 'sheet')}
    >
      {rename.logline || LOGLINE_EMPTY}
    </button>
  );

  // WO-170：書內匯入的完成提示與「復原」。資料在 state.bookImportUndo（10 秒倒數不隨換畫面重算）。
  const importUndo = state.bookImportUndo && state.bookImportUndo.projectId === book.id ? state.bookImportUndo : null;
  const importedIds = importUndo && importUndo.kind === 'chapters' ? new Set(importUndo.chapterIds) : undefined;
  function viewImported() {
    const target = importUndo?.firstChapterId;
    if (!importUndo || !target) return;
    actions.viewedBookImport(book.id);
    remember(target);
    navigate(`/p/${book.id}/write/${target}`);
  }
  function undoImported() {
    if (!importUndo) return;
    flushLiveDraftNow();
    // 復原後目前這一章若被拿掉了，改去還在的章。
    const afterNodes = planBookImportUndo(book, importUndo).nodes;
    const removedCurrent = Boolean(chapterId && !findNode(afterNodes, chapterId));
    const fallback = writingOrder(afterNodes).find((node) => node.type === 'file');
    // 剛送出的編輯框字可能讓這次匯入當場結算（一改字就確認）；那時沒有東西可復原，也不跳頁。
    if (!actions.undoBookImport(book.id)) return;
    if (importUndo.kind === 'merge') setEditorEpoch((epoch) => epoch + 1);
    if (removedCurrent) navigate(writePath(book.id, fallback?.id ?? null));
  }
  const importBar = importUndo ? (
    <div className="undo-slot" key={importUndo.startedAt}>
      <div className="undo-bar is-book-import" data-testid="book-import-bar-undo" role="status">
        <span data-testid="book-import-done-text">{importUndo.doneText}</span>
        <span className="book-import-actions">
          {!importUndo.viewed && importUndo.firstChapterId ? (
            <button type="button" data-testid="book-import-view" onClick={viewImported}>
              {BOOK_IMPORT_VIEW}
            </button>
          ) : null}
          <button type="button" data-testid="book-import-undo-btn" onClick={undoImported}>
            {BOOK_IMPORT_UNDO}
          </button>
        </span>
        <span className="undo-meter is-book-import" style={{ animationDelay: `-${Math.max(0, Date.now() - importUndo.startedAt)}ms` }} />
      </div>
    </div>
  ) : null;

  const picked = pickedId ? findNode(book.nodes, pickedId) : null;
  const menuNode = menu ? findNode(book.nodes, menu.id) : null;
  const confirmNode = confirmId ? findNode(book.nodes, confirmId) : null;
  const renameNodeNow = renameId ? findNode(book.nodes, renameId) : null;
  const chapter = chapterId ? findNode(book.nodes, chapterId) : null;
  const volumes = book.nodes.filter((node) => node.type === 'folder');

  function remember(id: string) {
    setMenu(null);
    const pane = scrollRef.current;
    const row = pane?.querySelector<HTMLElement>(`[data-node-id="${id}"]`);
    const offset = row && pane ? row.getBoundingClientRect().top - pane.getBoundingClientRect().top : 0;
    const place: TreePlace = treePlaceOf(book.nodes, id, offset);
    saveTreePlace(window.sessionStorage, book.id, place);
    setHighlightId(id);
    if (layoutMode === 'medium' || layoutMode === 'phone-landscape') {
      closePanel('left');
    }
  }

  /** WO-148：大綱點標題 → 與目錄點章同一條路徑（記住位置、收起浮出的目錄，再進正文）。 */
  function openFromOutline(id: string) {
    remember(id);
    navigate(`/p/${book.id}/write/${id}`);
  }

  function commit(
    next: ChapterNode[] | null,
    bar: string | null,
    extra?: Pick<UndoBar, 'structure' | 'deletedMany' | 'floating'> & { deleted?: DeletedRecord | null },
  ) {
    if (!next) return;
    if (bar) {
      setUndo({
        text: bar,
        token: Date.now(),
        deleted: extra?.deleted ?? undefined,
        structure: extra?.structure,
        deletedMany: extra?.deletedMany,
        floating: extra?.floating,
      });
    } else setUndo(null);
    actions.setNodes(book.id, next);
  }

  async function undoNow() {
    if (!undo) return;
    // WO-162：整批復原前，先把正文框的字照平常打字送出（字數才會入帳），再改目錄。
    if (undo.deletedMany || undo.structure?.kind === 'move-many') flushLiveDraftNow();
    const current = liveNodes();
    if (undo.deletedMany) {
      const records = undo.deletedMany;
      setUndo(null);
      pendingScroll.current = records[0]!.node.id;
      await actions.restoreDeletedChapters(book.id, records, current);
      return;
    }
    if (undo.deleted) {
      const deleted = undo.deleted;
      if (restoringDeletedIdsRef.current.has(deleted.id)) return;
      restoringDeletedIdsRef.current.add(deleted.id);
      setUndo(null);
      pendingScroll.current = deleted.node.id;
      try {
        const next = findNode(current, deleted.node.id)
          ? current
          : expandToNode(nodesAfterDeleteUndo(current, { snapshot: [], deleted }), deleted.node.id);
        await actions.restoreDeletedChapter(book.id, deleted, next);
      } finally {
        restoringDeletedIdsRef.current.delete(deleted.id);
      }
      return;
    } else if (undo.structure) {
      actions.setNodes(book.id, nodesAfterStructureUndo(current, undo.structure));
      if (undo.structure.kind === 'move' || undo.structure.kind === 'rename' || undo.structure.kind === 'progress') {
        pendingScroll.current = undo.structure.id;
      }
    }
    setUndo(null);
  }
  undoAction.current = undo ? () => { void undoNow(); } : null;

  function liveNodes(): ChapterNode[] {
    const live = readLiveDraftFromEditor();
    if (!live || live.projectId !== book.id || !findNode(book.nodes, live.chapterId)) return book.nodes;
    return updateNode(book.nodes, live.chapterId, (item) => ({ ...item, content: live.text }));
  }

  function removeNode(id: string) {
    const node = findNode(book.nodes, id);
    const next = withoutNode(book.nodes, id);
    if (!node || !next) return;
    const viewingChapterId =
      chapterId && findNode(book.nodes, chapterId) ? chapterId : null;
    const loseCurrentChapter =
      viewingChapterId != null &&
      (viewingChapterId === id || !findNode(next, viewingChapterId));
    const neighborId = loseCurrentChapter
      ? neighborChapterId(book.nodes, viewingChapterId, 1) ??
        neighborChapterId(book.nodes, viewingChapterId, -1)
      : null;
    const stamped = liveNodes();
    const when = Date.now();
    const record = deletedFromNode(
      stamped,
      id,
      when,
      `del-${when}-${id}`,
      getProjectCards(state, book.id),
    );
    if (record) void updateArchive((current) => archiveDeletion(current, record, versionsForNode(record.node, when)), 'delete');
    commit(next, treeDeletedToast(node.title), { deleted: record });
    if (pickedId === id) setPickedId(null);
    setConfirmId(null);
    setMenu(null);
    if (loseCurrentChapter) {
      if (neighborId && findNode(next, neighborId)) {
        navigate(`/p/${book.id}/write/${neighborId}`);
      } else {
        navigate(`/p/${book.id}/write`);
      }
    }
  }

  function moveChecked(destination: MoveDestination) {
    const next = moveNodesTo(book.nodes, multi.ids, destination);
    multi.openSheet(null);
    // 沒有任何位置變動時回傳的就是原本那些節點，不顯示「已移動」。
    if (!next || next.every((node, index) => node === book.nodes[index])) return;
    commit(next, multiMovedToast(multi.ids.length, multi.level), {
      structure: { kind: 'move-many', items: placesOf(book.nodes, multi.ids) },
      floating: true,
    });
    multi.clear();
  }

  function removeChecked() {
    // 剛打的字先入帳；之後的目錄要用併入正文框的那一份，不能拿舊的蓋回去。
    flushLiveDraftNow();
    const current = liveNodes();
    const next = withoutNodes(current, multi.ids);
    if (!next) return;
    const when = Date.now();
    const records = deletedRecordsFor(current, multi.ids, when, getProjectCards(state, book.id));
    const redirect = chapterId ? redirectAfterDelete(current, next, chapterId) : null;
    void updateArchive(
      (current) =>
        records.reduceRight((acc, record) => archiveDeletion(acc, record, versionsForNode(record.node, when)), current),
      'delete',
    );
    commit(next, multiDeletedToast(records.length, multi.level), { deletedMany: records, floating: true });
    multi.clear();
    if (!redirect) return;
    keepTreeOpenRef.current = true;
    navigate(redirect.chapterId ? `/p/${book.id}/write/${redirect.chapterId}` : `/p/${book.id}/write`);
  }

  function changeMultiLevel(level: ScreenMultiLevel) {
    multi.setLevel(level);
    // 切到幕：有幕的章（和它的卷）展開。展開收合不算改稿。
    if (level === 'scene') for (const id of collapsedAbove(book.nodes, level)) actions.toggleNode(book.id, id);
  }

  function finishRename(id: string, title: string, intent: RenameIntent) {
    const next = renameNode(book.nodes, id, title);
    if (!next) {
      setNameError(true);
      return;
    }
    commit(next, null);
    setRenameId(null);
    setInlineId(null);
    setNameError(false);
    setRenameIntent('stay');
    if (id === freshChapterId) setFreshChapterId(null);
    if (intent === 'write') navigate(`/p/${book.id}/write/${id}`, { state: { focusWriting: true } });
  }

  function cancelFresh(id: string | null) {
    if (id && id === freshChapterId) {
      const node = findNode(book.nodes, id);
      const next = discardFreshChapter(book.nodes, {
        id,
        freshId: freshChapterId,
        content: node?.content ?? '',
        childCount: node?.children?.length ?? 0,
      });
      if (next) {
        actions.setNodes(book.id, next);
        setUndo(null);
      }
    }
    setFreshChapterId(null);
    setRenameId(null);
    setInlineId(null);
    setNameError(false);
    setRenameIntent('stay');
  }

  function whenLabel(savedAt: number): string {
    const date = new Date(savedAt);
    return `${formatCalendarDateFromDate(date)} ${formatClockTime(date)}`;
  }

  async function recover(record: DeletedRecord, atEnd: boolean) {
    if (restoringDeletedIdsRef.current.has(record.id)) return;
    restoringDeletedIdsRef.current.add(record.id);
    try {
      const current = liveNodes();
      const placed = findNode(current, record.node.id)
        ? current
        : expandToNode(placeRecovered(current, record, atEnd), record.node.id);
      const { persisted } = await actions.restoreDeletedChapter(book.id, record, placed);
      if (persisted) {
        closeRecover();
      }
      setUndo(null);
      pendingScroll.current = record.node.id;
    } finally {
      restoringDeletedIdsRef.current.delete(record.id);
    }
  }

  async function restoreVersion(version: ChapterVersion) {
    const node = findNode(book.nodes, version.nodeId);
    if (!node || node.type === 'folder') return;
    const live = readLiveDraftFromEditor();
    const content = live && live.projectId === book.id && live.chapterId === node.id ? live.text : (node.content ?? '');
    const savedAt = Date.now();
    let kept = true;
    try {
      await updateArchive(
        (current) =>
          withVersion(
            current,
            versionFromNode({ id: node.id, title: node.title, content }, savedAt, `v-${savedAt}-${node.id}`),
          ),
        'restore',
      );
    } catch {
      kept = false;
    }
    const nextContent = contentAfterVersionRestore(kept, content, version.content);
    if (nextContent === content && !kept) return;
    actions.setNodes(
      book.id,
      updateNode(book.nodes, node.id, (item) => nodeAfterVersionRestore(item, { content: nextContent })),
    );
    if (chapterId === node.id) setEditorEpoch((value) => value + 1);
    closeRecover();
  }

  async function recoverCard(record: DeletedCardRecord, categoryName: string) {
    if (restoringCardIdsRef.current.has(record.id)) return;
    restoringCardIdsRef.current.add(record.id);
    let persisted = true;
    try {
      const result = await actions.restoreDeletedCard(book.id, record, {
        onPersistResult: (ok) => {
          persisted = ok;
        },
      });
      if (result && persisted) actions.toast(restoredCardToast(record.title, categoryName));
    } catch {
      // 與資料集頁相同：失敗時紀錄留在清單裡
    } finally {
      restoringCardIdsRef.current.delete(record.id);
    }
  }

  function shift(id: string, delta: -1 | 1) {
    const location = locateNode(book.nodes, id);
    const next = moveBy(book.nodes, id, delta);
    const title = findNode(book.nodes, id)?.title ?? '';
    if (next && location) {
      commit(next, treeMovedToast(title), {
        structure: { kind: 'move', id, parentId: location.parentId, index: location.index },
      });
      pendingScroll.current = id;
    }
  }

  function requestDelete(id: string) {
    const node = findNode(book.nodes, id);
    if (!node) return;
    if (removalImpact(node).needsConfirm) {
      setConfirmId(id);
      setMenu(null);
      return;
    }
    removeNode(id);
  }

  function addChapter(anchorId: string | null) {
    const id = `ch-${Date.now()}`;
    const title = titleForNewChapter(book.nodes, anchorId);
    const node: ChapterNode = {
      id,
      type: 'file',
      title,
      progress: 'Draft',
      content: '',
      expanded: true,
    };
    const next = insertBelowAnchor(book.nodes, anchorId, node);
    commit(next, treeAddedToast(title), { structure: { kind: 'add', id } });
    pendingScroll.current = id;
    setPickedId(id);
    setFreshChapterId(id);
    setRenameIntent('write');
    if (desktop) setInlineId(id);
    else setRenameId(id);
    setMenu(null);
  }

  function addVolume(anchorId: string | null) {
    const id = `vol-${Date.now()}`;
    const node: ChapterNode = { id, type: 'folder', title: TREE_NEW_VOLUME, expanded: true, children: [] };
    const anchor = anchorId ? locateNode(book.nodes, anchorId) : null;
    let rootIndex = book.nodes.length;
    if (anchor) {
      let cursor = anchorId;
      let location = locateNode(book.nodes, cursor ?? '');
      while (location?.parentId) {
        cursor = location.parentId;
        location = locateNode(book.nodes, cursor);
      }
      if (location) rootIndex = location.index + 1;
    }
    const next = book.nodes.slice();
    next.splice(rootIndex, 0, node);
    commit(next, treeAddedToast(TREE_NEW_VOLUME), { structure: { kind: 'add', id } });
    pendingScroll.current = id;
    // WO-124：新卷改名後留在目錄，不要沿用新章的 write 意圖而跳進正文。
    setRenameIntent('stay');
    setRenameId(id);
    setMenu(null);
  }

  // WO-124：卷內「＋ 在這卷新增章」。目標卷不在了就停手，免得掉到根層備援。
  function addChapterInVolume(volumeId: string) {
    if (!volumeStillExists(book.nodes, volumeId)) return;
    addChapter(volumeId);
  }

  function addSceneBelow(sceneNodeId: string) {
    const location = locateNode(book.nodes, sceneNodeId);
    const parentChapter = location?.parentId ? findNode(book.nodes, location.parentId) : null;
    if (!parentChapter || parentChapter.type !== 'file') return;
    let id = `sc-${Date.now()}`;
    while (findNode(book.nodes, id)) id = `${id}-1`;
    const scene = createScene(parentChapter, id);
    const next = insertSceneBelow(book.nodes, sceneNodeId, scene);
    if (!next) return;
    commit(next, treeAddedToast(scene.title), { structure: { kind: 'add', id: scene.id } });
    pendingScroll.current = scene.id;
    setPickedId(scene.id);
    setFreshChapterId(scene.id);
    setRenameIntent('write');
    if (desktop) setInlineId(scene.id);
    else setRenameId(scene.id);
    setMenu(null);
  }

  function addScene(chapterNodeId: string) {
    const chapterNode = findNode(book.nodes, chapterNodeId);
    if (!chapterNode || chapterNode.type !== 'file') return;
    const scene = createScene(chapterNode, `sc-${Date.now()}`);
    const parent = locateNode(book.nodes, chapterNodeId);
    if (!parent) return;
    const walk = (list: readonly ChapterNode[]): ChapterNode[] =>
      list.map((node) => {
        if (node.id !== chapterNodeId) {
          return node.children ? { ...node, children: walk(node.children) } : node;
        }
        return { ...node, expanded: true, children: [...(node.children ?? []), scene] };
      });
    commit(walk(book.nodes), treeAddedToast(scene.title), { structure: { kind: 'add', id: scene.id } });
    setMenu(null);
  }

  const deleteLabel = (node: ChapterNode) =>
    node.type === 'folder' ? TREE_DELETE_VOLUME : node.type === 'scene' ? TREE_DELETE_SCENE : TREE_DELETE_CHAPTER;

  const impact = confirmNode ? removalImpact(confirmNode) : null;

  const isYieldLeft =
    (layoutMode === 'phone-landscape' || layoutMode === 'medium') && sidePanels.left;
  const isYieldRight =
    (layoutMode === 'phone-landscape' || layoutMode === 'medium') && sidePanels.right;
  const yieldClasses = [
    isYieldLeft ? 'yield-left' : '',
    isYieldRight ? 'yield-right' : '',
    isYieldLeft || isYieldRight ? 'is-yielding' : '',
  ]
    .filter(Boolean)
    .join(' ');

  // WO-167：這個入口做得到哪些清單。刪稿暫存區與自己留的版本要有打開著的那一章才做得到。
  const recoverCounts: RecoverCounts = {};
  if (recoverAt) {
    if (chapter) recoverCounts.trash = getProjectTrash(state, book.id).length;
    recoverCounts.chapters = archive.deleted.length;
    recoverCounts.cards = archive.deletedCards?.length ?? 0;
    const versionChapterId = recoverAt.chapterId;
    if (versionChapterId) {
      if (chapter?.id === versionChapterId) {
        recoverCounts.manual = versionsForChapter(getProjectChapterVersions(state, book.id), versionChapterId).length;
      }
      recoverCounts.auto = archive.versions[versionChapterId]?.length ?? 0;
    }
  }
  const versionFor = recoverAt?.list === 'auto' ? recoverAt.chapterId : null;
  const cardsData = recoverAt?.list === 'cards' ? readWritingCardsData(state, book.id, book) : null;
  const backToHub = () => showRecoverList(null);

  return (
    <div
      className={[
        chapterId ? 'write-layout has-chapter' : 'write-layout',
        yieldClasses,
        sidePanels.left ? 'tree-open' : 'tree-closed',
        sidePanels.right ? 'aside-open' : 'aside-closed',
        focusMode ? 'is-focus-mode' : '',
        search.open ? (search.inTree ? 'is-tree-searching search-left' : `is-searching search-${search.side}`) : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid="write-screen"
      data-yield={isYieldLeft ? 'left' : isYieldRight ? 'right' : 'none'}
      data-yielding={isYieldLeft ? 'left' : isYieldRight ? 'right' : undefined}
    >
      <section
        className={[
          showOrganize ? 'tree-pane is-organizing' : 'tree-pane',
          sidePanels.left ? 'is-open' : 'is-closed',
        ]
          .filter(Boolean)
          .join(' ')}
        data-testid="chapter-tree"
        data-resizable={treeWidth.resizable || undefined}
        style={treeWidth.resizable ? ({ '--tree-pane-width': `${treeWidth.width}px` } as CSSProperties) : undefined}
      >
        <header className="topbar">
          {showOrganize ? (
            <h1>{TREE_ORGANIZE}</h1>
          ) : rename.inline ? (
            <InlineBookTitle key={book.id} logline={rename.logline} title={book.title} onCommit={rename.finish} />
          ) : (
            <BookTitleButton title={book.title} onClick={() => rename.open(desktop ? 'inline' : 'sheet')} />
          )}
          {showOrganize ? (
            <button
              type="button"
              className="button primary"
              data-testid="organize-done"
              onClick={() => {
                setOrganizing(false);
                multi.exit();
                if (organizeFromOutline) {
                  setOrganizeFromOutline(false);
                  chooseLeftTab('outline');
                }
              }}
            >
              {TREE_DONE}
            </button>
          ) : (
            <button
              type="button"
              className="icon-button tree-close-button"
              aria-label={CLOSE_CHAPTER_TREE_ARIA}
              onClick={() => {
                setMenu(null);
                closePanel('left');
              }}
              data-testid="close-tree-pane"
            >
              <CloseIcon size={20} />
            </button>
          )}
        </header>
        {treeVisible && !showOrganize && !rename.inline ? storyButton : null}
        {showOrganize ? null : (
          <div className="tree-search-tabs" role="tablist" aria-label={BOOK_SEARCH_TITLE} data-testid="tree-search-tabs">
            <button
              type="button"
              role="tab"
              className="tree-search-tab"
              aria-selected={shownTab === 'tree'}
              data-testid="tree-tab-tree"
              onClick={() => {
                if (searchInLeft) search.closeSearch();
                chooseLeftTab('tree');
              }}
            >
              <ListTreeIcon size={16} />
              {BOOK_SEARCH_TAB_TREE}
            </button>
            <button
              type="button"
              role="tab"
              className="tree-search-tab"
              aria-selected={shownTab === 'outline'}
              data-testid="tree-tab-outline"
              onClick={() => {
                // 先把正文還沒送出的字交出去，大綱的字數與開頭預覽才是最新的。
                flushLiveDraftNow();
                if (searchInLeft) search.closeSearch();
                chooseLeftTab('outline');
              }}
            >
              <BookOutlineIcon size={16} />
              {OUTLINE_TAB}
            </button>
            <button
              type="button"
              role="tab"
              className="tree-search-tab"
              aria-selected={shownTab === 'search'}
              data-testid="tree-tab-search"
              onClick={() => {
                // 四種版面都在目錄區塊內顯示同一個全書搜尋（窄版原本的搜尋入口照舊）。
                chooseLeftTab('search');
                search.openSearchInTree();
              }}
            >
              <SearchIcon size={16} />
              {BOOK_SEARCH_TAB_SEARCH}
            </button>
          </div>
        )}
        {searchInLeft ? <BookSearchPanel search={search} variant="left" compact={layoutMode === 'phone-landscape'} /> : null}
        {showOutline ? (
          <div className="scroll-pane outline-scroll" data-testid="outline-scroll">
            <OutlinePane
              nodes={book.nodes}
              onOpenNode={openFromOutline}
              onToggleVolume={(id) => actions.toggleNode(book.id, id)}
              onSaveSummary={(id, text) => actions.setSceneSummary(book.id, id, text)}
            />
          </div>
        ) : null}
        <div className="scroll-pane" ref={scrollRef} hidden={searchInLeft || showOutline}>
          <ChapterTree
            projectId={book.id}
            nodes={book.nodes}
            depth={0}
            selectedId={(showOrganize ? pickedId : chapterId ?? highlightId) ?? undefined}
            organizing={showOrganize}
            desktop={desktop}
            draggingId={draggingId}
            drop={drop}
            editingId={inlineId}
            onToggle={(id) => actions.toggleNode(book.id, id)}
            onMore={(id) => setMenu({ id, kind: desktop ? 'full' : 'short' })}
            onOpenChapter={remember}
            onPick={setPickedId}
            onProgress={(id) => setMenu({ id, kind: 'progress' })}
            onDragStart={(id) => {
              if (!desktop && !showOrganize) return;
              setDraggingId(id);
              setPickedId(id);
            }}
            onRename={(id, title) => finishRename(id, title, renameIntent)}
            onCancelRename={() => cancelFresh(inlineId)}
            onDismissInline={() => {
              setInlineId(null);
              setNameError(false);
            }}
            onInlineRename={(id) => {
              setPickedId(id);
              setInlineId(id);
            }}
            multi={showOrganize && multi.active ? multi.treeProps : undefined}
            inlineAdd={{
              onAddVolume: () => addVolume(null),
              onAddChapter: addChapterInVolume,
              onAddScene: addScene,
              onImportText: bookImport.pick,
            }}
            importedIds={importedIds}
          />
          {bookImport.reading ? (
            <p className="hint" role="status" data-testid="book-import-reading">
              {IMPORT_TEXT_WORKING}
            </p>
          ) : null}
          {archive.deleted.length > 0 ? (
            <button type="button" className="recover-deleted" data-testid="find-deleted" onClick={() => openRecover('chapters', null)}>
              {TREE_FIND_DELETED}
            </button>
          ) : null}
        </div>
        {undo && !searchInLeft ? (
          <div className={undo.floating ? 'undo-slot is-floating' : 'undo-slot'} key={undo.token}>
            <div className="undo-bar" data-testid="tree-undo">
              <span>{undo.text}</span>
              <button
                type="button"
                data-testid="tree-undo-btn"
                onClick={undoNow}
              >
                {TREE_UNDO}
              </button>
              <span className="undo-meter" />
            </div>
          </div>
        ) : null}
        {importBar && treeVisible && !searchInLeft ? importBar : null}
        {searchInLeft ? null : showOrganize && multi.active ? (
          <TreeMultiDock
            level={multi.level}
            count={multi.ids.length}
            hasScenes={multi.hasScenes}
            onLevel={changeMultiLevel}
            onMove={() => multi.openSheet('move')}
            onDelete={() => multi.openSheet('delete')}
            onEnd={multi.exit}
          />
        ) : showOrganize ? (
          <div className="organize-dock">
            <p className="hint">{picked ? treeSelectedHint(picked.title) : TREE_DRAG_HINT}</p>
            <div className="organize-actions">
              <button type="button" disabled={!picked || !canMoveBy(book.nodes, picked.id, -1)} onClick={() => picked && shift(picked.id, -1)}>
                {TREE_MOVE_UP}
              </button>
              <button type="button" disabled={!picked || !canMoveBy(book.nodes, picked.id, 1)} onClick={() => picked && shift(picked.id, 1)}>
                {TREE_MOVE_DOWN}
              </button>
              <button type="button" disabled={!picked} onClick={() => {
                if (!picked) return;
                setRenameIntent('stay');
                setRenameId(picked.id);
              }}>
                {TREE_RENAME}
              </button>
              <button type="button" disabled={!picked} onClick={() => picked && setMenu({ id: picked.id, kind: 'more' })}>
                {TREE_MORE}
              </button>
              <button
                type="button"
                className="organize-multi"
                data-testid="organize-multi"
                onClick={() => {
                  setPickedId(null);
                  multi.enter();
                }}
              >
                {MULTI_ENTER}
              </button>
            </div>
          </div>
        ) : showOutline ? (
          <div className="tree-tools outline-tools" data-testid="outline-tools">
            <button
              type="button"
              className="button secondary"
              data-testid="outline-organize"
              onClick={() => {
                // 切回「目錄」並進入既有的整理模式；整理完回到大綱。
                setOrganizeFromOutline(true);
                chooseLeftTab('tree', false);
                setOrganizing(true);
              }}
            >
              {OUTLINE_ORGANIZE}
            </button>
          </div>
        ) : (
          <div className="tree-tools" data-testid="tree-tools">
            <button type="button" className="button secondary" data-testid="organize-toggle" onClick={() => setOrganizing(true)}>
              {TREE_ORGANIZE}
            </button>
            <button
              type="button"
              className="button primary"
              data-testid="add-chapter"
              onClick={() => addChapter(highlightId ?? loadTreePlace(window.sessionStorage, book.id)?.nodeId ?? null)}
            >
              {TREE_ADD_CHAPTER}
            </button>
          </div>
        )}
        {showKeyboardHints && !showOrganize && !searchInLeft && !showOutline ? (
          <p className="hint tree-desktop-hint">{treeDesktopHint()}</p>
        ) : null}
      </section>
      {treeWidth.resizable ? <TreeResizeHandle {...treeWidth.handle} /> : null}
      <section
        className={['editor-pane', yieldClasses].filter(Boolean).join(' ')}
        data-testid="editor-pane"
        data-yield={isYieldLeft ? 'left' : isYieldRight ? 'right' : 'none'}
        data-yielding={isYieldLeft ? 'left' : isYieldRight ? 'right' : undefined}
      >
        {chapter ? (
          <EditorPane
            key={`${chapter.id}:${editorEpoch}`}
            projectId={book.id}
            chapter={chapter}
            search={search}
            cardJumpTarget={cardJumpTarget}
            onJumpToCard={handleJumpToCard}
            onClearCardJump={clearCardJump}
            recover={{
              list: recoverAt?.list ?? null,
              focusNote: recoverAt?.focusNote ?? false,
              active: recoverAt !== null,
              undoHost: recoverUndoHost,
              open: (list, focusNote) => openRecover(list, chapter.id, focusNote),
              back: backToHub,
              close: closeRecover,
            }}
            storyPreview={!treeVisible ? storyButton : null}
          />
        ) : chapterId ? (
          <div className="editor-empty">
            <p>{CHAPTER_NOT_FOUND}</p>
          </div>
        ) : (
          <div className="editor-empty wide-hint">
            <p>點左邊的章或幕開始寫作。</p>
            {!sidePanels.left ? (
              <button
                type="button"
                className="button primary wide-hint-open-tree"
                onClick={() => openPanel('left')}
                data-testid="open-tree-empty"
              >
                {OPEN_CHAPTER_TREE_ARIA}
              </button>
            ) : null}
          </div>
        )}
      </section>
      <aside
        className={[
          sidePanels.right ? 'write-aside is-open' : 'write-aside is-closed',
          cardEditing && layoutMode === 'wide' ? 'is-card-editing' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-testid="write-aside"
        aria-label={CARDS_PANEL_ARIA}
      >
        {sidePanels.right && layoutMode === 'wide' && (
          <WritingCardsDrawer
            key={book.id}
            projectId={book.id}
            jumpTarget={cardJumpTarget}
            resumeEditing={!rightPanelOpenAtEntry.current}
            onClose={() => {
              setCardJumpTarget(null);
              closePanel('right');
            }}
            onOpenInDataset={() => navigate(`/p/${book.id}/cards`)}
          />
        )}
      </aside>
      {search.side !== 'left' ? (
        <BookSearchPanel search={search} variant={search.side} compact={layoutMode === 'phone-landscape'} />
      ) : null}

      {menuNode && menu?.kind === 'progress' ? (
        <Sheet title={TREE_PROGRESS} testId="progress-menu" closeOnEscape onClose={() => setMenu(null)}>
          <div className="menu-list">
            {PROGRESS_ORDER.map((code) => (
              <button
                key={code}
                type="button"
                className={menuNode.progress === code ? 'menu-item is-current' : 'menu-item'}
                onClick={() => {
                  actions.setProgress(book.id, menuNode.id, code);
                  setMenu(null);
                }}
              >
                {progressLabel(code)}
                {menuNode.progress === code ? ' ✓' : ''}
              </button>
            ))}
          </div>
        </Sheet>
      ) : null}

      {menuNode && (menu?.kind === 'short' || menu?.kind === 'full' || menu?.kind === 'more') ? (
        <Sheet title={menuNode.title} testId="node-menu" closeOnEscape onClose={() => setMenu(null)}>
          {menu.kind === 'more' ? (
            <p className="hint">
              {treeMoreSummary(
                menuNode.type === 'folder' ? TREE_KIND_VOLUME : menuNode.type === 'scene' ? TREE_KIND_SCENE : TREE_KIND_CHAPTER,
                removalImpact(menuNode).chapters,
                removalImpact(menuNode).scenes,
                formatInteger(removalImpact(menuNode).words),
              )}
            </p>
          ) : null}
          {/* WO-166：整理目錄的「更多」不重複底部列已有的改名、上移、下移 */}
          {menu.kind !== 'more' ? (
            <button type="button" className="menu-item" onClick={() => {
              setMenu(null);
              setRenameIntent('stay');
              if (desktop) setInlineId(menuNode.id);
              else setRenameId(menuNode.id);
            }}>
              {TREE_RENAME}
              {showKeyboardHints ? <small>F2</small> : null}
            </button>
          ) : null}
          {menu.kind !== 'short' ? (
            <button type="button" className="menu-item" onClick={() => addChapter(menuNode.id)}>
              {TREE_ADD_CHAPTER_BELOW}
            </button>
          ) : null}
          {menu.kind !== 'short' ? (
            <button type="button" className="menu-item" onClick={() => addVolume(menuNode.id)}>
              {TREE_ADD_VOLUME}
            </button>
          ) : null}
          {menuNode.type === 'file' ? (
            <button type="button" className="menu-item" onClick={() => addScene(menuNode.id)}>
              {TREE_ADD_SCENE}
            </button>
          ) : null}
          {menuNode.type === 'scene' && menu.kind !== 'short' ? (
            <button type="button" className="menu-item" onClick={() => addSceneBelow(menuNode.id)}>
              {TREE_ADD_SCENE_BELOW}
            </button>
          ) : null}
          {menu.kind === 'full' ? (
            <>
              <button type="button" className="menu-item" disabled={!canMoveBy(book.nodes, menuNode.id, -1)} onClick={() => { shift(menuNode.id, -1); setMenu(null); }}>
                {TREE_MOVE_UP}
                {showKeyboardHints ? <small>{desktopMoveUpShortcut()}</small> : null}
              </button>
              <button type="button" className="menu-item" disabled={!canMoveBy(book.nodes, menuNode.id, 1)} onClick={() => { shift(menuNode.id, 1); setMenu(null); }}>
                {TREE_MOVE_DOWN}
                {showKeyboardHints ? <small>{desktopMoveDownShortcut()}</small> : null}
              </button>
            </>
          ) : null}
          {menuNode.type === 'file' && (menu.kind !== 'short' || volumes.length > 0) ? (
            <button type="button" className="menu-item" onClick={() => setMenu({ id: menuNode.id, kind: 'volume' })}>
              {TREE_MOVE_VOLUME}
            </button>
          ) : null}
          {menuNode.type !== 'folder' ? (
            <button
              type="button"
              className="menu-item"
              onClick={() => {
                openRecover('auto', menuNode.id);
                setMenu(null);
              }}
            >
              {TREE_FIND_VERSION}
            </button>
          ) : null}
          <div className="menu-sep" />
          <button type="button" className="menu-item danger" onClick={() => requestDelete(menuNode.id)}>
            {deleteLabel(menuNode)}
            {showKeyboardHints ? <small>Del</small> : null}
          </button>
        </Sheet>
      ) : null}

      {menu?.kind === 'volume' && menuNode?.type === 'file' ? (
        <Sheet title={TREE_MOVE_VOLUME} testId="volume-menu" closeOnEscape onClose={() => setMenu(null)}>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              const location = locateNode(book.nodes, menuNode.id);
              const next = moveChapterToVolume(book.nodes, menuNode.id, null);
              commit(
                next,
                treeMovedToast(menuNode.title),
                location
                  ? { structure: { kind: 'move', id: menuNode.id, parentId: location.parentId, index: location.index } }
                  : undefined,
              );
              setMenu(null);
            }}
          >
            {TREE_MOVE_ROOT}
          </button>
          {volumes.map((volume) => (
            <button
              key={volume.id}
              type="button"
              className="menu-item"
              onClick={() => {
                const location = locateNode(book.nodes, menuNode.id);
                const next = moveChapterToVolume(book.nodes, menuNode.id, volume.id);
                commit(
                  next,
                  treeMovedToast(menuNode.title),
                  location
                    ? { structure: { kind: 'move', id: menuNode.id, parentId: location.parentId, index: location.index } }
                    : undefined,
                );
                setMenu(null);
              }}
            >
              {volume.title}
            </button>
          ))}
        </Sheet>
      ) : null}

      {renameNodeNow ? (
        <div className="sheet-backdrop" role="presentation" onClick={() => cancelFresh(renameId)}>
          <form
            className="dialog"
            role="dialog"
            data-testid="rename-dialog"
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.namedItem('title');
              const value = input instanceof HTMLInputElement ? input.value : '';
              finishRename(renameNodeNow.id, value, renameIntent);
            }}
          >
            <h2>
              {renameIntent === 'write'
                ? renameNodeNow.type === 'scene'
                  ? TREE_NAME_NEW_SCENE
                  : TREE_NAME_NEW_CHAPTER
                : TREE_RENAME}
            </h2>
            <input
              name="title"
              data-testid="rename-title"
              defaultValue={renameNodeNow.title}
              autoFocus
              onFocus={(event) => focusTitleInput(event.currentTarget)}
            />
            {nameError ? <p className="hint">{TREE_EMPTY_NAME}</p> : null}
            <div className="dialog-actions rename-actions">
              <button type="button" className="button secondary" onClick={() => cancelFresh(renameNodeNow.id)}>
                {TREE_CANCEL}
              </button>
              <button type="submit" className="button primary">
                {renameIntent === 'write' ? TREE_START_WRITING : TREE_SAVE_NAME}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {confirmNode && impact ? (
        <div className="sheet-backdrop" role="presentation" onClick={() => setConfirmId(null)}>
          <div className="dialog" role="dialog" data-testid="delete-confirm" onClick={(event) => event.stopPropagation()}>
            <h2>{treeDeleteQuestion(confirmNode.title)}</h2>
            <p>{treeDeleteImpact(impact.chapters, impact.scenes, formatInteger(impact.words))}</p>
            <p className="hint">{TREE_UNDO_HINT}</p>
            {deleteConfirmShowsRecoverable(archivePersistOk) ? (
              <p className="hint">{deleteRecoverableHint(desktop)}</p>
            ) : null}
            <div className="dialog-actions delete-actions">
              <button
                type="button"
                className="button danger"
                onClick={() => removeNode(confirmNode.id)}
              >
                {TREE_CONFIRM_DELETE}
              </button>
              <button type="button" className="button secondary keep" onClick={() => setConfirmId(null)}>
                {TREE_KEEP}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {multi.active && multi.sheet === 'move' && multi.ids.length > 0 ? (
        <Sheet title={MULTI_MOVE_TITLE} testId="multi-move-menu" closeOnEscape onClose={() => multi.openSheet(null)}>
          <TreeMultiMoveList nodes={book.nodes} level={multi.level} checked={multi.treeProps.checked} onPick={moveChecked} />
        </Sheet>
      ) : null}

      {multi.active && multi.sheet === 'delete' && multi.ids.length > 0 ? (
        <TreeMultiDeleteConfirm
          nodes={liveNodes()}
          level={multi.level}
          ids={multi.ids}
          archivePersistOk={archivePersistOk}
          desktop={desktop}
          onDelete={removeChecked}
          onKeep={() => multi.openSheet(null)}
        />
      ) : null}

      {recoverAt && recoverAt.list === null ? (
        <RecoverSheet layoutMode={layoutMode} onClose={closeRecover}>
          <RecoverHub
            tab={recoverAt.tab}
            counts={recoverCounts}
            onTab={(tab) => setRecoverAt({ ...recoverAt, tab })}
            onPick={showRecoverList}
            undoHostRef={setRecoverUndoHost}
          />
        </RecoverSheet>
      ) : null}

      {versionFor ? (
        <RecoverSheet
          title={RECOVER_LIST_TITLES.auto}
          testId="version-sheet"
          layoutMode={layoutMode}
          onBack={backToHub}
          onClose={preview ? () => setPreview(null) : closeRecover}
        >
          {(archive.versions[versionFor] ?? []).length === 0 ? (
            <p className="hint">{TREE_VERSION_EMPTY}</p>
          ) : (
            <div className="version-list">
              {(archive.versions[versionFor] ?? []).map((version) => (
                <div key={version.id} className="version-row">
                  <span>{versionRowLabel(whenLabel(version.savedAt), formatInteger(countWords(version.content)))}</span>
                  <button type="button" onClick={() => setPreview(version)}>
                    {TREE_VERSION_PREVIEW}
                  </button>
                </div>
              ))}
            </div>
          )}
        </RecoverSheet>
      ) : null}

      {preview ? (
        <div className="sheet-backdrop recover-preview-backdrop" role="presentation" onClick={() => setPreview(null)}>
          <div className="dialog" role="dialog" data-testid="version-preview" onClick={(event) => event.stopPropagation()}>
            <h2>{preview.title}</h2>
            <p className="hint">{TREE_VERSION_READONLY}</p>
            <textarea className="version-preview" readOnly value={preview.content} aria-label={TREE_VERSION_PREVIEW} />
            <div className="dialog-actions">
              <button type="button" className="button secondary" onClick={() => setPreview(null)}>
                {TREE_CANCEL}
              </button>
              <button type="button" className="button primary" onClick={() => restoreVersion(preview)}>
                {TREE_RESTORE_VERSION}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {recoverAt?.list === 'chapters' ? (
        <RecoverSheet
          title={RECOVER_LIST_TITLES.chapters}
          testId="deleted-sheet"
          layoutMode={layoutMode}
          onBack={backToHub}
          onClose={closeRecover}
        >
          <div className="version-list">
            {archive.deleted.map((record) => (
              <div key={record.id} className="deleted-row">
                <strong>{record.title}</strong>
                <p className="hint">{versionRowLabel(whenLabel(record.deletedAt), formatInteger(removalImpact(record.node).words))}</p>
                <div className="dialog-actions">
                  <button type="button" className="button secondary" onClick={() => recover(record, false)}>
                    {TREE_PUT_BACK}
                  </button>
                  <button type="button" className="button secondary" onClick={() => recover(record, true)}>
                    {TREE_PUT_END}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </RecoverSheet>
      ) : null}

      {cardsData ? (
        <RecoverSheet
          title={RECOVER_LIST_TITLES.cards}
          testId="recover-cards-sheet"
          layoutMode={layoutMode}
          onBack={backToHub}
          onClose={closeRecover}
        >
          <DeletedCardsList
            embedded
            deletedCards={archive.deletedCards ?? []}
            categories={cardsData.categories}
            onRestore={(record) =>
              void recoverCard(record, cardsData.categories.find((c) => c.id === record.category)?.name ?? '未知分類')
            }
            device={getDeviceName(layoutMode, pointer)}
            layoutMode={layoutMode}
          />
        </RecoverSheet>
      ) : null}
      {rename.dialogs}
      {/* WO-170：書內匯入的選檔欄與視窗；目錄收起來時（按「去看看」之後）完成提示浮在寫作畫面。 */}
      {bookImport.input}
      {bookImport.dialog}
      {importBar && (!treeVisible || searchInLeft) ? <div className="book-import-float" data-testid="book-import-float">{importBar}</div> : null}
    </div>
  );
}

function Sheet({
  title,
  testId,
  onClose,
  closeOnEscape = false,
  children,
}: {
  title: string;
  testId: string;
  onClose: () => void;
  closeOnEscape?: boolean;
  children: ReactNode;
}) {
  const { mode } = useLayout();

  useEffect(() => {
    if (!closeOnEscape) return;
    if (mode !== 'medium' && mode !== 'wide') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeOnEscape, mode, onClose]);

  return (
    <div className="sheet-backdrop" role="presentation" onClick={onClose}>
      <div className="sheet" role="dialog" data-testid={testId} onClick={(event) => event.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
