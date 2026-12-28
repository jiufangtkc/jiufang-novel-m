import React, { useEffect, useReducer, useRef, useState } from 'react';
import { ManuscriptNotFound } from '../components/ManuscriptNotFound';
import { useNavigate, useParams } from 'react-router-dom';
import { BackIcon, ChevronIcon, CloseIcon } from '../components/Icons';
import { CardEditor } from '../components/CardEditor';
import { cardContentPreviewPlainText } from '../components/cardMarkdown';
import { CategoryManager } from '../components/CategoryManager';
import { DeletedCardsList } from '../components/DeletedCardsList';
import { RecoverFocusScope } from '../components/RecoverFocusScope';
import { RecoverHub, RecoverSheet, RECOVER_LIST_TITLES } from '../components/RecoverSheet';
import './cardsScreen.css';
import {
  BACK_TO_CARDS_ARIA,
  BACK_TO_CATEGORIES_ARIA,
  cardCollapseAria,
  cardDetailAria,
  cardExpandAria,
  CARDS_COLUMN_CARDS,
  CARDS_COLUMN_CATEGORIES,
  CARDS_COLUMN_CONTENT,
  CARDS_EMPTY_CARD_HINT,
  CARDS_EMPTY_CATEGORY_HINT,
  CARDS_DRAG_TOP_LEVEL_ACTIVE,
  CARDS_DRAG_TOP_LEVEL_HINT,
  CARDS_EMPTY_IN_CATEGORY_HINT,
  CARDS_HEADING,
  cardsCountLabel,
  CARDS_PREVIEW_EMPTY_HINT,
  categoryRowAria,
  CLOSE_CARDS_ARIA,
  displayCardTitle,
  SAMPLE_CARDS_NOTICE,
  TIMELINE_VIEW_CARDS,
  TIMELINE_VIEW_TIMELINE,
  TREE_UNDO_HINT,
} from '../copy/userFacing';
import {
  ADD_CARD_BUTTON,
  ADD_SUBCARD_BUTTON,
  CARD_MENU_MOVE_CATEGORY,
  CARD_MOVE_SUBCARDS_NOTE,
  CONFIRM_DELETE_BUTTON,
  DELETED_CARDS_TITLE,
  DELETE_CARD_BUTTON,
  DUPLICATE_CARD_BUTTON,
  deleteCardQuestion,
  deleteSubcardsImpact,
  deletedCardsListHint,
  deletedCardToastTitle,
  EDIT_CARD_CANCEL,
  EDIT_CARD_MORE,
  getDeviceName,
  KEEP_CARD_BUTTON,
  ADD_CATEGORY_BUTTON,
  ORGANIZE_CATEGORIES_BUTTON,
  restoredCardToast,
  savedCardToast,
  UNDO_BUTTON,
  undoCountdownText,
  undoToastSpoken,
} from '../copy/cardEditCopy';
import { type ChapterNode, findNode } from '../data/demo';
import {
  DEFAULT_PROJECT_CATEGORY_ORDER_RAW,
  DEMO_CARDS,
  type DemoCard,
} from '../data/demoCards';
import {
  buildCardTree,
  cardVisualStyles,
  cardsViewReducer,
  countCardsInCategory,
  shouldResetForProject,
  type VisibleCardRow,
} from '../domain/cards';
import {
  buildCardListView,
  collectParentCardIds,
  getBulkCollapseAction,
  type CardSortMode,
} from '../domain/cardListView';
import {
  CARDS_COLLAPSE_ALL_ARIA,
  CARDS_COLLAPSE_ALL_BUTTON,
  CARDS_EXPAND_ALL_ARIA,
  CARDS_EXPAND_ALL_BUTTON,
  CARDS_SEARCH_ARIA,
  CARDS_SEARCH_CLEAR_ARIA,
  CARDS_SEARCH_CLEAR_BUTTON,
  cardsSearchCountLabel,
  cardsSearchEmptyHint,
  CARDS_SEARCH_PLACEHOLDER,
  CARDS_SORT_DEFAULT_LABEL,
  CARDS_SORT_DRAG_DISABLED_HINT,
  CARDS_SORT_GROUP_ARIA,
  CARDS_SORT_NAME_LABEL,
  CARDS_SORT_RECENT_LABEL,
} from '../copy/cardListCopy';
import {
  readCardListPrefs,
  touchCardModified,
  writeCardSortMode,
} from '../state/cardListPrefs';
import {
  addCustomCategory,
  CATEGORY_TIMELINE,
  deleteCustomCategory,
  moveCategoryInOrder,
  renameCustomCategory,
  resolveVisibleCategories,
  type ResolvedCategoryItem,
} from '../domain/cardCategories';
import { addCard, addSubCard, duplicateCard } from '../domain/cardOps';
import { findQuickIdeaCategory } from '../domain/quickIdea';
import {
  QUICK_IDEA_CATEGORY_LIST_HINT,
  QUICK_IDEA_LIST_HINT,
  QUICK_IDEA_MOVE_BUTTON,
} from '../copy/quickIdeaCopy';
import { QuickIdeaMoveSheet } from '../components/QuickIdeaMoveSheet';
import '../components/quickIdea.css';
import { deletedFromCard, type DeletedCardRecord } from '../domain/cardArchive';
import { extractTimelineChapters } from '../domain/timeline';
import { type FileCard } from '../db/projectFile';
import { bookArchive } from '../db/chapterArchive';
import { useLayout } from '../layout';
import { isBuiltinSampleBook } from '../domain/builtinSampleBook';
import { getProjectCards, getProjectCategorySettings, useProject, useSample } from '../state/sampleStore';
import { loadTreePlace } from './treeScroll';
import { CARD_DELETED_NOTICE } from '../copy/navMemoryCopy';
import { DEFAULT_CARD_COLOR, formatCardColorForSave } from '../domain/cardColors';
import {
  clearCardDraft,
  emptyCardsPlace,
  getCardDraft,
  patchCardsPlace,
  readCardsPlace,
  resolveRememberedCard,
  saveCardDraft,
  writeReturnPath,
} from '../state/navMemory';
import { useCardsPlaceMemory } from '../state/useCardsPlaceMemory';
import '../components/navMemory.css';
import {
  CARD_MOUSE_DRAG_THRESHOLD_PX,
  CARD_TOUCH_LONG_PRESS_MS,
  CARD_TOUCH_SCROLL_CANCEL_PX,
  IDLE_CARD_DRAG_STATE,
  applyCardNestDrop,
  canDropCardToTopLevel,
  hasExceededDragDistance,
  reduceCardDrag,
  type CardDragState,
} from './cardDragNest';

function findFirstContentNode(nodes: readonly ChapterNode[]): ChapterNode | null {
  for (const node of nodes) {
    if (node.type !== 'folder' && node.content && node.content.trim()) {
      return node;
    }
    if (node.children) {
      const found = findFirstContentNode(node.children);
      if (found) return found;
    }
  }
  return null;
}

export interface CardsScreenProps {
  initialCategoryId?: string | null;
  initialCardId?: string | null;
  initialCollapsedIds?: Iterable<string>;
  initialEditorMode?: 'preview' | 'edit';
  initialPickingColor?: boolean;
  initialShowCardMenu?: boolean;
  initialConfirmDeleteCardId?: string | null;
  initialShowDeletedCards?: boolean;
  /** WO-167：測試用，直接停在「找回」總頁。 */
  initialShowRecoverHub?: boolean;
  initialDeletedCards?: readonly DeletedCardRecord[];
  initialDeletedCardIds?: readonly string[];
  initialUndoRecord?: DeletedCardRecord | null;
  initialIsOrganizingCategories?: boolean;
  /** WO-182：測試用初始搜尋關鍵字。 */
  initialSearchQuery?: string;
  /** WO-182：測試用初始排序模式。 */
  initialSortMode?: CardSortMode;
  /** WO-182：測試用卡片最近修改時間（毫秒）。 */
  initialCardModifiedAt?: Readonly<Record<string, number>>;
}

/**
 * WO-65：每本書各記各的。換書時整個重新掛載，直接讀那本書自己的記憶，
 * 不會先顯示上一本書的分類或卡片再改掉。
 */
export function CardsScreen(props: CardsScreenProps = {}) {
  const { projectId = '' } = useParams();
  return <CardsScreenBody key={projectId} {...props} />;
}

function CardsScreenBody(props: CardsScreenProps) {
  // WO-65：測試或外層有指定初始畫面時照指定；否則讀這本書記住的位置（與寫作頁看卡片共用）
  const fromProps =
    props.initialCategoryId !== undefined ||
    props.initialCardId !== undefined ||
    props.initialEditorMode !== undefined;
  const {
    initialCategoryId = null,
    initialCardId = null,
    initialCollapsedIds,
    initialEditorMode = 'preview',
    initialPickingColor = false,
    initialShowCardMenu = false,
    initialConfirmDeleteCardId = null,
    initialShowDeletedCards = false,
    initialShowRecoverHub = false,
    initialDeletedCards = [],
    initialDeletedCardIds = [],
    initialUndoRecord = null,
    initialIsOrganizingCategories = false,
    initialSearchQuery = '',
    initialSortMode,
    initialCardModifiedAt,
  } = props;
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const project = useProject(projectId);
  const { state: sampleState, actions } = useSample();
  const { mode: layoutMode, pointer: pointerMode } = useLayout();
  const [remembered] = useState(() => (fromProps ? null : readCardsPlace(projectId)));
  // 有還沒按「完成」的暫存就是編輯中
  const hasDraft = (cardId: string | null) => Boolean(cardId && !fromProps && getCardDraft(projectId, cardId));
  // WO-182：資料集卡片快速篩選、排序與本機修改時間（不寫入 .db）
  const [cardSearchQuery, setCardSearchQuery] = useState(initialSearchQuery);
  const [cardSortMode, setCardSortMode] = useState<CardSortMode>(() => {
    if (initialSortMode !== undefined) return initialSortMode;
    if (fromProps) return 'default';
    return readCardListPrefs(projectId).sortMode;
  });
  const [cardModifiedAt, setCardModifiedAt] = useState<Record<string, number>>(() => {
    if (initialCardModifiedAt !== undefined) return { ...initialCardModifiedAt };
    if (fromProps) return {};
    return readCardListPrefs(projectId).modifiedAt;
  });

  const [editorMode, setEditorMode] = useState<'preview' | 'edit'>(() =>
    fromProps ? initialEditorMode : hasDraft(remembered?.cardId ?? null) ? 'edit' : 'preview',
  );
  const [cardDeletedNotice, setCardDeletedNotice] = useState(false);
  const [pickingColor, setPickingColor] = useState(initialPickingColor);
  const [savedNotice, setSavedNotice] = useState<string | undefined>(undefined);
  // WO-144：「改分類」正在改的那張卡（靈感清單列、WO-166 起卡片 ⋯ 選單）
  const [movingCardId, setMovingCardId] = useState<string | null>(null);
  // WO-166：剛新增、要把游標放在標題的那張卡
  const [titleFocusCardId, setTitleFocusCardId] = useState<string | null>(null);

  // WO-61 整理分類狀態
  const [isOrganizingCategories, setIsOrganizingCategories] = useState(
    initialIsOrganizingCategories,
  );
  const [openAddCategoryDialog, setOpenAddCategoryDialog] = useState(false);

  // WO-61 刪除、更多動作選單、最近刪除與 10 秒復原狀態
  const [showCardMenu, setShowCardMenu] = useState(initialShowCardMenu);
  const [confirmDeleteCardId, setConfirmDeleteCardId] = useState<string | null>(
    initialConfirmDeleteCardId,
  );
  // WO-167：showDeletedCards＝「最近刪除的卡片」清單開著；showRecoverHub＝停在「找回」總頁。兩者都沒開就是沒開「找回」。
  const [showDeletedCards, setShowDeletedCards] = useState(initialShowDeletedCards);
  const [showRecoverHub, setShowRecoverHub] = useState(initialShowRecoverHub);
  const [deletedCards, setDeletedCards] = useState<readonly DeletedCardRecord[]>(
    initialDeletedCards,
  );
  const [deletedIds, setDeletedIds] = useState<Set<string>>(
    () => new Set(initialDeletedCardIds),
  );
  const [undoState, setUndoState] = useState<{
    record: DeletedCardRecord;
    title: string;
    token: number;
    remainingSeconds: number;
  } | null>(() => {
    if (initialUndoRecord) {
      const subCount = Math.max(0, (initialUndoRecord.cards?.length ?? 1) - 1);
      return {
        record: initialUndoRecord,
        title: deletedCardToastTitle(initialUndoRecord.title, subCount),
        token: Date.now(),
        remainingSeconds: 10,
      };
    }
    return null;
  });

  const [state, dispatch] = useReducer(
    cardsViewReducer,
    fromProps || !remembered
      ? {
          selectedCategoryId: initialCategoryId,
          selectedCardId: initialCardId,
          collapsedIds: new Set(initialCollapsedIds ?? []),
        }
      : {
          selectedCategoryId: remembered.categoryId,
          selectedCardId: remembered.cardId,
          collapsedIds: new Set(remembered.collapsedIds),
        },
  );

  const { selectedCategoryId, selectedCardId, collapsedIds } = state;
  const prevProjectIdRef = useRef(projectId);
  const placeMemory = useCardsPlaceMemory(
    projectId,
    { categoryId: selectedCategoryId, cardId: selectedCardId, collapsedIds },
    !fromProps,
  );
  const checkedRemembered = useRef(fromProps);
  const cardIdsRef = useRef<readonly string[]>([]);
  const restoringRecordIdsRef = useRef(new Set<string>());
  // WO-172：卡片清單拖曳成為另一張卡片的子卡片
  const [cardDrag, setCardDrag] = useState<CardDragState>(IDLE_CARD_DRAG_STATE);
  const [dragGhost, setDragGhost] = useState<{ title: string; x: number; y: number } | null>(null);
  const cardListRef = useRef<HTMLUListElement>(null);
  const dragStateRef = useRef<CardDragState>(IDLE_CARD_DRAG_STATE);
  const rawCardsRef = useRef<readonly FileCard[]>([]);
  const visibleCardsRef = useRef<readonly FileCard[]>([]);
  const collapsedIdsRef = useRef<ReadonlySet<string>>(new Set());
  const suppressClickRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    dragCleanupRef.current?.();
    return () => {
      dragCleanupRef.current?.();
    };
  }, [selectedCategoryId]);

  useEffect(() => {
    if (cardSortMode !== 'default') {
      dragCleanupRef.current?.();
    }
  }, [cardSortMode]);

  // 訂閱 IndexedDB 歸檔庫之最近刪除紀錄
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    bookArchive.read(projectId).then((archive) => {
      if (active && archive.deletedCards) {
        setDeletedCards((prev) => (prev.length > 0 ? prev : (archive.deletedCards ?? [])));
      }
    });
    const unsubscribe = bookArchive.subscribe((bookId, archive) => {
      if (active && bookId === projectId && archive.deletedCards) {
        setDeletedCards(archive.deletedCards);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [projectId]);

  // 10 秒倒數計時復原
  useEffect(() => {
    if (!undoState) return;
    const timeout = window.setTimeout(() => {
      setUndoState(null);
    }, 10000);
    const interval = window.setInterval(() => {
      setUndoState((prev) => {
        if (!prev) return null;
        if (prev.remainingSeconds <= 1) return null;
        return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
      });
    }, 1000);
    return () => {
      window.clearTimeout(timeout);
      window.clearInterval(interval);
    };
  }, [undoState?.token]);

  useEffect(() => {
    if (shouldResetForProject(prevProjectIdRef.current, projectId)) {
      prevProjectIdRef.current = projectId;
      setCardSearchQuery('');
      dispatch({ type: 'RESET_FOR_PROJECT', projectId });
    }
  }, [projectId]);

  // WO-65：記住的那張卡片已被刪除：停在原分類清單（保留清單位置），提示可到最近刪除找回。
  // 不把那張卡片的暫存套到別張卡片，也不自動復活它。
  useEffect(() => {
    if (checkedRemembered.current || !project) return;
    checkedRemembered.current = true;
    const resolved = resolveRememberedCard(
      { ...(remembered ?? emptyCardsPlace()), categoryId: selectedCategoryId, cardId: selectedCardId },
      new Set(cardIdsRef.current),
    );
    if (resolved.cardDeleted) {
      setCardDeletedNotice(true);
      setEditorMode('preview');
      dispatch({ type: 'BACK_TO_CARDS' });
    }
  });

  if (!project) {
    return (
      <div className="page" data-testid="cards-screen">
        <ManuscriptNotFound />
      </div>
    );
  }

  const isDesktopFile = project.origin === 'file';
  // WO-75：範例卡片提示只在內建範例書出現，與是否從檔案開啟無關
  const isSampleNotice = isBuiltinSampleBook(project);
  const rawProjectCards = isDesktopFile
    ? (project.cards ?? (projectId ? getProjectCards(sampleState, projectId) : []))
    : isSampleNotice
      ? (() => {
          // 範例卡片只在內建範例書使用
          const base = project.cards && project.cards.length > 0 ? project.cards : DEMO_CARDS;
          const idSet = new Set(base.map((c) => c.id));
          const extra = DEMO_CARDS.filter((c) => !idSet.has(c.id));
          return extra.length > 0 ? [...base, ...extra] : base;
        })()
      : (project.cards ?? (projectId ? getProjectCards(sampleState, projectId) : []));
  const cards = rawProjectCards.filter((c) => !deletedIds.has(c.id));
  cardIdsRef.current = cards.map((c) => c.id);
  rawCardsRef.current = rawProjectCards;
  visibleCardsRef.current = cards;
  collapsedIdsRef.current = collapsedIds;

  const categorySettings = (() => {
    if (project?.origin === 'file' && !project.categoryOrderRaw && !project.categoriesMetaRaw) {
      const fromStore = projectId ? getProjectCategorySettings(sampleState, projectId) : null;
      if (fromStore && (fromStore.categoryOrder || fromStore.categoriesMeta !== '{}')) {
        return fromStore;
      }
      return {
        categoryOrder: DEFAULT_PROJECT_CATEGORY_ORDER_RAW,
        expandedCategories: null,
        categoriesMeta: '{}',
      };
    }
    if (project) {
      return {
        categoryOrder:
          project.categoryOrderRaw !== undefined
            ? project.categoryOrderRaw
            : (projectId ? getProjectCategorySettings(sampleState, projectId).categoryOrder : DEFAULT_PROJECT_CATEGORY_ORDER_RAW),
        expandedCategories:
          project.expandedCategoriesRaw !== undefined
            ? project.expandedCategoriesRaw
            : (projectId ? getProjectCategorySettings(sampleState, projectId).expandedCategories : null),
        categoriesMeta:
          project.categoriesMetaRaw !== undefined
            ? project.categoriesMetaRaw
            : (projectId ? getProjectCategorySettings(sampleState, projectId).categoriesMeta : '{}'),
      };
    }
    return projectId
      ? getProjectCategorySettings(sampleState, projectId)
      : {
          categoryOrder: DEFAULT_PROJECT_CATEGORY_ORDER_RAW,
          expandedCategories: null,
          categoriesMeta: '{}',
        };
  })();

  const categories: readonly ResolvedCategoryItem[] = resolveVisibleCategories({
    categoryOrder: categorySettings.categoryOrder,
    categoriesMeta: categorySettings.categoriesMeta,
    cards,
  });
  const currentCategory = selectedCategoryId
    ? categories.find((c) => c.id === selectedCategoryId) ?? null
    : null;
  // WO-144：這本稿子有沒有名叫「靈感」的自訂分類（只讀取，不建立）
  const quickIdeaCategoryId = findQuickIdeaCategory({
    cards: rawProjectCards,
    categoryOrder: categorySettings.categoryOrder,
    categoriesMeta: categorySettings.categoriesMeta,
  });
  const isQuickIdeaCategory = Boolean(
    currentCategory && quickIdeaCategoryId && currentCategory.id === quickIdeaCategoryId,
  );
  const currentCard = selectedCardId
    ? cards.find((c) => c.id === selectedCardId) ?? null
    : null;

  const recordCardModified = (cardId: string) => {
    if (!projectId || !cardId) return;
    if (fromProps) {
      setCardModifiedAt((prev) => {
        let maxExisting = 0;
        for (const value of Object.values(prev)) {
          if (value > maxExisting) maxExisting = value;
        }
        return { ...prev, [cardId]: Math.max(Date.now(), maxExisting + 1) };
      });
      return;
    }
    const nextPrefs = touchCardModified(projectId, cardId);
    setCardModifiedAt(nextPrefs.modifiedAt);
  };

  const handleSortModeChange = (nextMode: CardSortMode) => {
    setCardSortMode(nextMode);
    if (!fromProps && projectId) {
      writeCardSortMode(projectId, nextMode);
    }
  };

  const handleClearSearch = () => {
    setCardSearchQuery('');
  };

  const toggleCollapse = (cardId: string) => {
    dispatch({ type: 'TOGGLE_COLLAPSE', cardId });
  };

  const handleSelectCard = (cardId: string) => {
    // WO-65：這張卡片有還沒按「完成」的暫存，就直接回到編輯中
    setEditorMode(hasDraft(cardId) ? 'edit' : 'preview');
    setTitleFocusCardId(null);
    setCardDeletedNotice(false);
    setPickingColor(false);
    setSavedNotice(undefined);
    setShowCardMenu(false);
    setShowDeletedCards(false);
    setIsOrganizingCategories(false);
    dispatch({ type: 'SELECT_CARD', cardId });
  };

  const handleSelectCategory = (categoryId: string) => {
    setEditorMode('preview');
    setCardDeletedNotice(false);
    setPickingColor(false);
    setSavedNotice(undefined);
    setShowCardMenu(false);
    setShowDeletedCards(false);
    setIsOrganizingCategories(false);
    setCardSearchQuery('');
    dispatch({ type: 'SELECT_CATEGORY', categoryId });
  };

  // WO-65：「返回」只離開編輯畫面，打到一半的字已隨打隨存在這個裝置，不當作放棄
  const handleBackToCards = () => {
    setEditorMode('preview');
    setPickingColor(false);
    setSavedNotice(undefined);
    setShowCardMenu(false);
    dispatch({ type: 'BACK_TO_CARDS' });
  };

  const handleBackToCategories = () => {
    setEditorMode('preview');
    setCardDeletedNotice(false);
    setPickingColor(false);
    setSavedNotice(undefined);
    setShowCardMenu(false);
    setShowDeletedCards(false);
    setIsOrganizingCategories(false);
    setCardSearchQuery('');
    dispatch({ type: 'BACK_TO_CATEGORIES' });
  };

  const handleOpenDeletedCards = () => {
    setShowDeletedCards(true);
    setIsOrganizingCategories(false);
    setEditorMode('preview');
    setPickingColor(false);
    setSavedNotice(undefined);
    setShowCardMenu(false);
  };

  const handleMoveCategoryUp = (code: string) => {
    if (!projectId) return;
    const result = moveCategoryInOrder({
      code,
      direction: 'up',
      categoryOrder: categorySettings.categoryOrder,
      categoriesMeta: categorySettings.categoriesMeta,
      cards,
    });
    if (result.moved) {
      actions.setCardCategories(projectId, {
        categoryOrder: result.nextCategoryOrder,
      });
    }
  };

  const handleMoveCategoryDown = (code: string) => {
    if (!projectId) return;
    const result = moveCategoryInOrder({
      code,
      direction: 'down',
      categoryOrder: categorySettings.categoryOrder,
      categoriesMeta: categorySettings.categoriesMeta,
      cards,
    });
    if (result.moved) {
      actions.setCardCategories(projectId, {
        categoryOrder: result.nextCategoryOrder,
      });
    }
  };

  const handleRenameCategory = (code: string, newName: string) => {
    if (!projectId) return;
    const result = renameCustomCategory({
      code,
      newName,
      categoriesMeta: categorySettings.categoriesMeta,
    });
    if (result.renamed) {
      actions.setCardCategories(projectId, {
        categoriesMeta: result.nextCategoriesMeta,
      });
    }
  };

  const handleDeleteCategory = (code: string) => {
    if (!projectId) return;
    const result = deleteCustomCategory({
      code,
      categoryOrder: categorySettings.categoryOrder,
      categoriesMeta: categorySettings.categoriesMeta,
      cards,
      expandedCategories: categorySettings.expandedCategories,
    });
    if (result.deleted) {
      actions.setCardCategories(projectId, {
        categoryOrder: result.nextCategoryOrder,
        categoriesMeta: result.nextCategoriesMeta,
        ...(result.nextExpandedCategories !== undefined
          ? { expandedCategories: result.nextExpandedCategories }
          : {}),
      });
      if (selectedCategoryId === code) {
        dispatch({ type: 'BACK_TO_CATEGORIES' });
      }
    }
  };

  const handleAddCategory = (name: string) => {
    if (!projectId) return;
    const result = addCustomCategory({
      name,
      categoryOrder: categorySettings.categoryOrder,
      categoriesMeta: categorySettings.categoriesMeta,
    });
    if (result.added) {
      actions.setCardCategories(projectId, {
        categoryOrder: result.nextCategoryOrder,
        categoriesMeta: result.nextCategoriesMeta,
      });
    }
  };

  const handleMoveCardToCategory = (targetCategoryId: string) => {
    const cardId = movingCardId;
    setMovingCardId(null);
    if (!projectId || !cardId) return;
    const moved = actions.moveCardToCategory(projectId, cardId, targetCategoryId);
    if (moved && selectedCardId === cardId) {
      // 卡片已離開目前分類，不再停留在它的內容畫面
      setEditorMode('preview');
      dispatch({ type: 'BACK_TO_CARDS' });
    }
  };

  // WO-166：新增後直接編輯、游標在標題；暫存做法與看卡片抽屜相同
  const openNewCardInEditor = (newCard: FileCard) => {
    if (!fromProps) {
      saveCardDraft(projectId, newCard.id, {
        title: newCard.title,
        content: newCard.content,
        color: formatCardColorForSave(newCard.color || DEFAULT_CARD_COLOR),
        ...(newCard.category === CATEGORY_TIMELINE && !newCard.parent_id
          ? { storyTime: newCard.storyTime ?? '', chapterId: newCard.chapterId ?? null }
          : {}),
      });
    }
    setTitleFocusCardId(newCard.id);
    setEditorMode('edit');
    setPickingColor(false);
    setSavedNotice(undefined);
    setShowCardMenu(false);
    dispatch({ type: 'SELECT_CARD', cardId: newCard.id });
  };

  const handleAddCard = () => {
    if (!projectId || !currentCategory) return;
    const nextCards = addCard(rawProjectCards, { category: currentCategory.id });
    const newCard = nextCards[nextCards.length - 1];
    if (!newCard) return;
    actions.setCards(projectId, nextCards);
    recordCardModified(newCard.id);
    openNewCardInEditor(newCard);
  };

  const handleAddSubCard = (parentId: string) => {
    if (!projectId) return;
    const parent = rawProjectCards.find((c) => c.id === parentId);
    if (!parent) return;
    const nextCards = addSubCard(rawProjectCards, parentId);
    const newCard = nextCards[nextCards.length - 1];
    if (!newCard) return;
    actions.setCards(projectId, nextCards);
    recordCardModified(newCard.id);
    if (collapsedIds.has(parentId)) {
      dispatch({ type: 'TOGGLE_COLLAPSE', cardId: parentId });
    }
    openNewCardInEditor(newCard);
  };

  // WO-161（九方 2026-12-09 核准）：只複製這一張，打開新卡片並停在預覽。
  const handleDuplicateCard = (cardId: string) => {
    if (!projectId) return;
    const source = rawProjectCards.find((c) => c.id === cardId);
    const { cards: nextCards, newCardId } = duplicateCard(rawProjectCards, cardId);
    if (!source || !newCardId) return;
    actions.setCards(projectId, nextCards);
    recordCardModified(newCardId);
    if (source.parent_id && collapsedIds.has(source.parent_id)) {
      dispatch({ type: 'TOGGLE_COLLAPSE', cardId: source.parent_id });
    }
    setEditorMode('preview');
    setPickingColor(false);
    setSavedNotice(undefined);
    setShowCardMenu(false);
    dispatch({ type: 'SELECT_CARD', cardId: newCardId });
  };

  const renderAddCardButton = () => (
    <button
      type="button"
      className="cards-header-action-btn"
      onClick={handleAddCard}
      data-testid="add-card-btn"
    >
      {ADD_CARD_BUTTON}
    </button>
  );

  // 記住的卡片已不在（剛打開、還沒切回清單前也一樣顯示提示）
  const rememberedCardGone = Boolean(
    remembered?.cardId && selectedCardId === remembered.cardId && !cards.some((c) => c.id === selectedCardId),
  );
  const deletedNotice = cardDeletedNotice || rememberedCardGone ? (
    <p className="nav-memory-notice" role="status" data-testid="card-deleted-notice">
      {CARD_DELETED_NOTICE}
    </p>
  ) : null;

  const renderTimelineViewSwitch = () => {
    if (!currentCategory || currentCategory.id !== CATEGORY_TIMELINE) return null;
    return (
      <div
        className="timeline-entry-switch"
        role="tablist"
        aria-label={currentCategory.name}
        data-testid="timeline-entry-switch"
      >
        <button
          type="button"
          role="tab"
          aria-selected="true"
          className="timeline-entry-tab is-active"
          data-testid="timeline-entry-cards-btn"
        >
          {TIMELINE_VIEW_CARDS}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="false"
          className="timeline-entry-tab"
          data-testid="timeline-entry-timeline-btn"
          onClick={() => {
            if (!projectId) return;
            patchCardsPlace(projectId, {
              categoryId: CATEGORY_TIMELINE,
              cardId: null,
              collapsedIds: [...collapsedIds],
            });
            navigate(`/p/${projectId}/cards/timeline`);
          }}
        >
          {TIMELINE_VIEW_TIMELINE}
        </button>
      </div>
    );
  };

  // WO-182：依目前分類計算卡片樹、全部展開／收合狀態與篩選／排序後的顯示清單
  const categoryCardTree = currentCategory ? buildCardTree(cards, currentCategory.id) : [];
  const categoryCardCount = currentCategory ? countCardsInCategory(cards, currentCategory.id) : 0;
  const categoryParentIds = collectParentCardIds(categoryCardTree);
  const bulkCollapseAction = getBulkCollapseAction(categoryParentIds, collapsedIds);
  const cardListView = buildCardListView(categoryCardTree, {
    query: cardSearchQuery,
    sortMode: cardSortMode,
    collapsedIds,
    modifiedAt: cardModifiedAt,
  });

  const handleBulkCollapseToggle = () => {
    if (!bulkCollapseAction) return;
    dispatch({
      type: bulkCollapseAction === 'collapse-all' ? 'COLLAPSE_ALL' : 'EXPAND_ALL',
      cardIds: categoryParentIds,
    });
  };

  const renderCardListToolbar = () => {
    if (!currentCategory || categoryCardCount === 0) return null;
    const sortOptions: readonly { mode: CardSortMode; label: string }[] = [
      { mode: 'default', label: CARDS_SORT_DEFAULT_LABEL },
      { mode: 'recent', label: CARDS_SORT_RECENT_LABEL },
      { mode: 'name', label: CARDS_SORT_NAME_LABEL },
    ];
    return (
      <div className="cards-list-toolbar" data-testid="cards-list-toolbar">
        <div className="cards-search-box" role="search">
          <input
            type="search"
            className="cards-search-input"
            value={cardSearchQuery}
            onChange={(e) => setCardSearchQuery(e.target.value)}
            placeholder={CARDS_SEARCH_PLACEHOLDER}
            aria-label={CARDS_SEARCH_ARIA}
            data-testid="cards-search-input"
          />
          {cardSearchQuery.length > 0 && (
            <button
              type="button"
              className="cards-search-clear-btn"
              onClick={handleClearSearch}
              aria-label={CARDS_SEARCH_CLEAR_ARIA}
              data-testid="cards-search-clear-btn"
            >
              <CloseIcon size={16} />
            </button>
          )}
        </div>
        <div className="cards-list-controls">
          <div
            className="cards-sort-group"
            role="group"
            aria-label={CARDS_SORT_GROUP_ARIA}
            data-testid="cards-sort-group"
          >
            {sortOptions.map((opt) => {
              const isActive = cardSortMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  className={isActive ? 'cards-sort-btn is-active' : 'cards-sort-btn'}
                  aria-pressed={isActive}
                  onClick={() => handleSortModeChange(opt.mode)}
                  data-testid={`cards-sort-${opt.mode}`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          {bulkCollapseAction !== null && !cardListView.hasActiveSearch && (
            <button
              type="button"
              className="cards-bulk-collapse-btn"
              onClick={handleBulkCollapseToggle}
              aria-label={
                bulkCollapseAction === 'collapse-all'
                  ? CARDS_COLLAPSE_ALL_ARIA
                  : CARDS_EXPAND_ALL_ARIA
              }
              data-bulk-action={bulkCollapseAction}
              data-testid="cards-toggle-expand-all-btn"
            >
              {bulkCollapseAction === 'collapse-all'
                ? CARDS_COLLAPSE_ALL_BUTTON
                : CARDS_EXPAND_ALL_BUTTON}
            </button>
          )}
        </div>
        {cardSortMode !== 'default' && (
          <p className="cards-toolbar-hint" data-testid="cards-sort-drag-hint">
            {CARDS_SORT_DRAG_DISABLED_HINT}
          </p>
        )}
        {cardListView.hasActiveSearch && cardListView.rows.length > 0 && (
          <p className="cards-toolbar-hint" role="status" data-testid="cards-search-count">
            {cardsSearchCountLabel(cardListView.totalMatchCount)}
          </p>
        )}
      </div>
    );
  };

  const renderCategoryCardsPane = (
    rows: readonly VisibleCardRow[],
    selectedId: string | null,
  ) => {
    const quickIdeaHint = isQuickIdeaCategory ? (
      <p className="quick-idea-list-hint" data-testid="quick-idea-list-hint">
        {QUICK_IDEA_LIST_HINT}
      </p>
    ) : null;
    if (rows.length === 0) {
      if (cardListView.hasActiveSearch && categoryCardCount > 0) {
        return (
          <>
            {quickIdeaHint}
            {deletedNotice}
            <div className="cards-empty-category-pane" data-testid="cards-search-empty">
              <p className="empty-note">{cardsSearchEmptyHint(cardSearchQuery.trim())}</p>
              <button
                type="button"
                className="cards-search-empty-clear-btn"
                onClick={handleClearSearch}
                data-testid="cards-search-empty-clear-btn"
              >
                {CARDS_SEARCH_CLEAR_BUTTON}
              </button>
            </div>
          </>
        );
      }
      return (
        <>
          {quickIdeaHint}
          {deletedNotice}
          <div className="cards-empty-category-pane" data-testid="category-cards-empty">
            <p className="empty-note">{CARDS_EMPTY_IN_CATEGORY_HINT}</p>
          </div>
        </>
      );
    }
    return (
      <>
        {renderTopLevelDropZone()}
        {quickIdeaHint}
        {deletedNotice}
        {renderCardList(rows, selectedId)}
      </>
    );
  };

  // 刪除確認卡片資訊與子卡片（只在目前稿子的 cards 裡找）
  const targetConfirmCard = confirmDeleteCardId
    ? (cards.find((c) => c.id === confirmDeleteCardId) ?? null)
    : null;
  const confirmRecord = targetConfirmCard
    ? deletedFromCard(rawProjectCards, targetConfirmCard.id)
    : null;
  const confirmSubcards = confirmRecord
    ? confirmRecord.cards.filter((c) => c.id !== targetConfirmCard!.id)
    : [];

  const handleConfirmDelete = async (cardId: string) => {
    const cardToDelete = cards.find((c) => c.id === cardId) ?? targetConfirmCard;
    if (!cardToDelete) return;

    const record =
      confirmRecord ??
      deletedFromCard(rawProjectCards, cardId, Date.now(), `del-card-${Date.now()}-${cardId}`);
    const subCount = confirmSubcards.length;

    const idsToRemove = record ? record.cards.map((c) => c.id) : [cardId];
    setDeletedIds((prev) => {
      const next = new Set(prev);
      for (const id of idsToRemove) next.add(id);
      return next;
    });

    if (record) {
      setDeletedCards((prev) => [record, ...prev.filter((r) => r.id !== record.id)].slice(0, 10));
      setUndoState({
        record,
        title: deletedCardToastTitle(cardToDelete.title, subCount),
        token: Date.now(),
        remainingSeconds: 10,
      });
    }

    setConfirmDeleteCardId(null);
    setShowCardMenu(false);
    dispatch({ type: 'BACK_TO_CARDS' });

    if (projectId) {
      try {
        await actions.deleteCard(projectId, cardId);
      } catch {
        // ignore
      }
    }
  };

  const handleUndo = async () => {
    if (!undoState?.record) return;
    const record = undoState.record;
    if (restoringRecordIdsRef.current.has(record.id)) return;
    restoringRecordIdsRef.current.add(record.id);

    const restoredIds = [record.rootCardId, ...(record.cards ?? []).map((c) => c.id)];
    setUndoState(null);
    let persisted = true;
    try {
      if (projectId) {
        const result = await actions.restoreDeletedCard(projectId, record, {
          onPersistResult: (ok) => {
            persisted = ok;
          },
        });
        if (!result) return;
      }
      setDeletedIds((prev) => {
        const next = new Set(prev);
        for (const id of restoredIds) next.delete(id);
        return next;
      });
      dispatch({ type: 'SELECT_CARD', cardId: record.rootCardId });
      if (persisted) {
        setDeletedCards((prev) => prev.filter((r) => r.id !== record.id));
        const categoryName =
          categories.find((c) => c.id === record.category)?.name ?? '未知分類';
        actions.toast(restoredCardToast(record.title, categoryName));
      }
    } catch {
      // ignore
    } finally {
      restoringRecordIdsRef.current.delete(record.id);
    }
  };

  const handleRestoreFromList = async (record: DeletedCardRecord) => {
    if (restoringRecordIdsRef.current.has(record.id)) return;
    restoringRecordIdsRef.current.add(record.id);

    const restoredIds = [record.rootCardId, ...(record.cards ?? []).map((c) => c.id)];
    let persisted = true;
    try {
      if (projectId) {
        const result = await actions.restoreDeletedCard(projectId, record, {
          onPersistResult: (ok) => {
            persisted = ok;
          },
        });
        if (!result) return;
      }
      setDeletedIds((prev) => {
        const next = new Set(prev);
        for (const id of restoredIds) next.delete(id);
        return next;
      });
      if (persisted) {
        setDeletedCards((prev) => prev.filter((r) => r.id !== record.id));
        const categoryName =
          categories.find((c) => c.id === record.category)?.name ?? '未知分類';
        actions.toast(restoredCardToast(record.title, categoryName));
      }
    } catch {
      // ignore
    } finally {
      restoringRecordIdsRef.current.delete(record.id);
    }
  };

  const previewNode: ChapterNode | null = (() => {
    if (!project) return null;
    const treePlaceNodeId =
      typeof window !== 'undefined' && window.sessionStorage
        ? loadTreePlace(window.sessionStorage, project.id)?.nodeId
        : null;
    if (treePlaceNodeId) {
      const node = findNode(project.nodes, treePlaceNodeId);
      if (node && node.type !== 'folder' && node.content?.trim()) {
        return node;
      }
    }
    if (project.lastOpenedNodeId) {
      const node = findNode(project.nodes, project.lastOpenedNodeId);
      if (node && node.type !== 'folder' && node.content?.trim()) {
        return node;
      }
    }
    return findFirstContentNode(project.nodes);
  })();

  // 輔助渲染：分類清單（含最下方「最近刪除」入口與「整理分類」按鈕）
  const renderCategoryList = (selectedId: string | null) => (
    <div className="category-list-container" data-testid="category-list-container">
      {quickIdeaCategoryId ? (
        <p className="quick-idea-list-hint" data-testid="quick-idea-category-hint">
          {QUICK_IDEA_CATEGORY_LIST_HINT}
        </p>
      ) : null}
      <ul className="category-list" data-testid="category-list">
        {categories.map((cat) => {
          const count = countCardsInCategory(cards, cat.id);
          const isActive = !showDeletedCards && !isOrganizingCategories && selectedId === cat.id;
          return (
            <li key={cat.id}>
              <button
                type="button"
                className={isActive ? 'category-card is-active' : 'category-card'}
                onClick={() => {
                  setShowDeletedCards(false);
                  setIsOrganizingCategories(false);
                  handleSelectCategory(cat.id);
                }}
                aria-label={categoryRowAria(cat.name, count)}
                aria-current={isActive ? 'true' : undefined}
                data-testid={`category-row-${cat.id}`}
              >
                <span className="category-name">{cat.name}</span>
                <span className="category-count">{cardsCountLabel(count)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="category-list-bottom-section" data-testid="category-list-bottom-section">
        <button
          type="button"
          className={`category-card deleted-cards-entry${showDeletedCards ? ' is-active' : ''}`}
          onClick={handleOpenDeletedCards}
          aria-label={DELETED_CARDS_TITLE}
          aria-current={showDeletedCards ? 'true' : undefined}
          data-testid="recent-deleted-entry-btn"
        >
          <span className="category-name">
            <span className="deleted-entry-icon" aria-hidden="true">🗑</span>
            {DELETED_CARDS_TITLE}
          </span>
          {deletedCards.length > 0 && (
            <span className="category-count">{deletedCards.length}</span>
          )}
        </button>
      </div>
      <div className="cards-categories-footer" data-testid="cards-categories-footer">
        <button
          type="button"
          className="cards-organize-btn"
          onClick={() => {
            setOpenAddCategoryDialog(false);
            setIsOrganizingCategories(true);
            setShowDeletedCards(false);
          }}
          data-testid="organize-categories-btn"
        >
          <span>{ORGANIZE_CATEGORIES_BUTTON}</span>
        </button>
        <button
          type="button"
          className="cards-add-cat-btn"
          onClick={() => {
            setOpenAddCategoryDialog(true);
            setIsOrganizingCategories(true);
            setShowDeletedCards(false);
          }}
          data-testid="add-category-entry-btn"
        >
          <span>{ADD_CATEGORY_BUTTON}</span>
        </button>
      </div>
    </div>
  );

  const handleCardPointerDown = (cardId: string, event: React.PointerEvent<HTMLLIElement>) => {
    // WO-182：非預設排序模式下停用手動拖曳階層，避免破壞既有拖曳整理體驗
    if (cardSortMode !== 'default') return;
    if (event.pointerType !== 'touch' && event.button !== 0) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('.card-chevron-button, .quick-idea-move-button')
    ) {
      return;
    }

    dragCleanupRef.current?.();

    const pointerId = event.pointerId;
    const isTouch = event.pointerType === 'touch';
    const startX = event.clientX;
    const startY = event.clientY;
    let started = false;
    let longPressTimer: number | null = null;

    const isOverTopLevelZone = (clientX: number, clientY: number): boolean => {
      const zone = cardListRef.current
        ?.closest('.scroll-pane')
        ?.querySelector<HTMLElement>('[data-card-drop-top-level]');
      if (!zone) return false;
      const box = zone.getBoundingClientRect();
      return (
        clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
      );
    };

    const findHitCardId = (clientX: number, clientY: number): string | null => {
      const listEl = cardListRef.current;
      if (!listEl) return null;
      const pane = listEl.closest('.scroll-pane');
      const bounds = (pane ?? listEl).getBoundingClientRect();
      if (
        clientX < bounds.left ||
        clientX > bounds.right ||
        clientY < bounds.top ||
        clientY > bounds.bottom
      ) {
        return null;
      }
      const rows = listEl.querySelectorAll<HTMLElement>('[data-card-id]');
      for (const rowEl of rows) {
        const box = rowEl.getBoundingClientRect();
        if (
          clientX >= box.left &&
          clientX <= box.right &&
          clientY >= box.top &&
          clientY <= box.bottom
        ) {
          return rowEl.dataset.cardId ?? null;
        }
      }
      return null;
    };

    const autoScrollList = (clientX: number, clientY: number) => {
      // 指標停在頂層落點區時不往上捲，避免清單在浮條底下持續移動
      if (isOverTopLevelZone(clientX, clientY)) return;
      const pane = cardListRef.current?.closest('.scroll-pane');
      if (!pane) return;
      const rect = pane.getBoundingClientRect();
      if (clientY < rect.top + 48) pane.scrollTop -= 14;
      else if (clientY > rect.bottom - 48) pane.scrollTop += 14;
    };

    const updateHover = (clientX: number, clientY: number) => {
      // 命中偵測優先檢查頂層落點區，未命中才比對清單內各卡片
      const topLevel = isOverTopLevelZone(clientX, clientY);
      const targetId = topLevel ? null : findHitCardId(clientX, clientY);
      const step = reduceCardDrag(
        dragStateRef.current,
        { type: 'hover', targetId, topLevel },
        visibleCardsRef.current,
      );
      if (step.state !== dragStateRef.current) {
        dragStateRef.current = step.state;
        setCardDrag(step.state);
      }
    };

    const activateDrag = (x: number, y: number) => {
      if (started) return;
      started = true;
      suppressClickRef.current = true;
      const step = reduceCardDrag(
        dragStateRef.current,
        { type: 'start', cardId },
        visibleCardsRef.current,
      );
      dragStateRef.current = step.state;
      setCardDrag(step.state);
      const dragged = visibleCardsRef.current.find((c) => c.id === cardId);
      setDragGhost({ title: displayCardTitle(dragged?.title), x, y });
      updateHover(x, y);
    };

    const cleanup = () => {
      if (longPressTimer !== null) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onWindowBlur);
      if (isTouch) {
        window.removeEventListener('touchmove', onTouchMove);
        window.removeEventListener('contextmenu', onContextMenu, true);
      }
      if (dragCleanupRef.current === cancelAndCleanup) {
        dragCleanupRef.current = null;
      }
    };

    const resetVisualDrag = () => {
      dragStateRef.current = IDLE_CARD_DRAG_STATE;
      setCardDrag(IDLE_CARD_DRAG_STATE);
      setDragGhost(null);
    };

    const cancelSession = (reason: 'pointercancel' | 'escape', clearSuppress = true) => {
      if (started) {
        const step = reduceCardDrag(
          dragStateRef.current,
          { type: reason },
          visibleCardsRef.current,
        );
        dragStateRef.current = step.state;
      }
      cleanup();
      resetVisualDrag();
      if (clearSuppress) {
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      } else {
        suppressClickRef.current = false;
      }
    };

    const cancelAndCleanup = () => {
      cancelSession('pointercancel', false);
    };

    const onTouchMove = (touchEvent: TouchEvent) => {
      if (started) touchEvent.preventDefault();
    };

    const onContextMenu = (menuEvent: MouseEvent) => {
      if (started) menuEvent.preventDefault();
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (!started) {
        if (isTouch) {
          if (
            hasExceededDragDistance(
              startX,
              startY,
              moveEvent.clientX,
              moveEvent.clientY,
              CARD_TOUCH_SCROLL_CANCEL_PX,
            )
          ) {
            cancelSession('pointercancel', false);
          }
          return;
        }
        if (
          !hasExceededDragDistance(
            startX,
            startY,
            moveEvent.clientX,
            moveEvent.clientY,
            CARD_MOUSE_DRAG_THRESHOLD_PX,
          )
        ) {
          return;
        }
        activateDrag(moveEvent.clientX, moveEvent.clientY);
        return;
      }
      autoScrollList(moveEvent.clientX, moveEvent.clientY);
      setDragGhost((prev) =>
        prev ? { ...prev, x: moveEvent.clientX, y: moveEvent.clientY } : null,
      );
      updateHover(moveEvent.clientX, moveEvent.clientY);
    };

    const onPointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      if (!started) {
        cleanup();
        return;
      }
      const step = reduceCardDrag(
        dragStateRef.current,
        { type: 'pointerup' },
        visibleCardsRef.current,
      );
      cleanup();
      resetVisualDrag();
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);

      if (step.commit && projectId) {
        const { nextCards, moved } = applyCardNestDrop(
          rawCardsRef.current,
          step.commit.dragId,
          step.commit.targetParentId,
        );
        if (moved) {
          actions.setCards(projectId, nextCards);
          if (
            step.commit.targetParentId !== null &&
            collapsedIdsRef.current.has(step.commit.targetParentId)
          ) {
            dispatch({ type: 'TOGGLE_COLLAPSE', cardId: step.commit.targetParentId });
          }
        }
      }
    };

    const onPointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      cancelSession('pointercancel');
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        cancelSession('escape');
      }
    };

    const onWindowBlur = () => {
      cancelSession('pointercancel');
    };

    dragCleanupRef.current = cancelAndCleanup;
    if (isTouch) {
      longPressTimer = window.setTimeout(() => {
        longPressTimer = null;
        activateDrag(startX, startY);
      }, CARD_TOUCH_LONG_PRESS_MS);
      window.addEventListener('touchmove', onTouchMove, { passive: false });
      window.addEventListener('contextmenu', onContextMenu, true);
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onWindowBlur);
  };

  // 輔助渲染：卡片清單
  const renderCardList = (rows: readonly VisibleCardRow[], selectedId: string | null) => (
    <ul
      ref={cardListRef}
      className={cardDrag.dragId ? 'card-list is-dragging' : 'card-list'}
      data-testid="category-card-list"
    >
      {rows.map((row) => {
        const visual = cardVisualStyles(row.card.color);
        const indentPx = Math.min(row.level, 2) * 16;
        const summary = cardContentPreviewPlainText(row.card.content);
        const isSelected = selectedId === row.card.id;
        const isDragging = cardDrag.dragId === row.card.id;
        const isDropTarget = cardDrag.dropTargetId === row.card.id;

        const inlineStyle: React.CSSProperties = {
          marginLeft: `${indentPx}px`,
          ...(visual
            ? {
                borderLeft: visual.borderLeft,
                backgroundImage: visual.backgroundImage,
                backgroundColor: visual.backgroundColor,
              }
            : {}),
        };

        return (
          <li
            key={row.card.id}
            className={[
              'card-item',
              isSelected ? 'is-active' : '',
              isDragging ? 'is-dragging' : '',
              isDropTarget ? 'is-drop-target' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={inlineStyle}
            data-testid={`card-row-${row.card.id}`}
            data-card-id={row.card.id}
            data-level={row.level}
            data-dragging={isDragging ? 'true' : undefined}
            data-drop-target={isDropTarget ? 'true' : undefined}
            onPointerDown={(e) => handleCardPointerDown(row.card.id, e)}
          >
            {row.hasChildren && (
              <button
                type="button"
                className="card-chevron-button"
                aria-label={
                  row.isExpanded
                    ? cardCollapseAria(row.card.title)
                    : cardExpandAria(row.card.title)
                }
                onClick={() => toggleCollapse(row.card.id)}
                data-testid={`card-toggle-${row.card.id}`}
              >
                <ChevronIcon expanded={row.isExpanded} size={18} />
              </button>
            )}
            <button
              type="button"
              className="card-item-button"
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                handleSelectCard(row.card.id);
              }}
              aria-label={cardDetailAria(row.card.title)}
              aria-current={isSelected ? 'true' : undefined}
              data-testid={`card-select-${row.card.id}`}
            >
              <span className="card-item-title">{displayCardTitle(row.card.title)}</span>
              {summary && <span className="card-item-summary">{summary}</span>}
            </button>
            {isQuickIdeaCategory && (
              <button
                type="button"
                className="quick-idea-move-button"
                onClick={() => setMovingCardId(row.card.id)}
                data-testid={`quick-idea-move-${row.card.id}`}
              >
                {QUICK_IDEA_MOVE_BUTTON}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );

  // 只在拖曳「子卡片」時顯示；外層為零高度的 sticky 容器，浮條以絕對定位浮蓋，不擠動清單
  const renderTopLevelDropZone = () => {
    if (!cardDrag.dragId || !canDropCardToTopLevel(visibleCardsRef.current, cardDrag.dragId)) {
      return null;
    }
    return (
      <div className="card-top-drop-anchor">
        <div
          className={cardDrag.dropTopLevel ? 'card-top-drop-zone is-active' : 'card-top-drop-zone'}
          data-card-drop-top-level="true"
          data-testid="card-top-drop-zone"
          data-active={cardDrag.dropTopLevel ? 'true' : undefined}
        >
          {cardDrag.dropTopLevel ? CARDS_DRAG_TOP_LEVEL_ACTIVE : CARDS_DRAG_TOP_LEVEL_HINT}
        </div>
      </div>
    );
  };

  const renderCardDragGhost = () =>
    cardDrag.dragId && dragGhost ? (
      <div
        className="card-drag-ghost"
        data-testid="card-drag-ghost"
        aria-hidden="true"
        style={{ left: `${dragGhost.x}px`, top: `${dragGhost.y}px` }}
      >
        {dragGhost.title}
      </div>
    ) : null;

  const timelineChapters = extractTimelineChapters(project.nodes);

  // 輔助渲染：卡片內容（整合 CardEditor、挑色、⋯選單與刪除）
  const renderCardDetail = (card: FileCard | DemoCard) => {
    const cardSubcards = cards
      .filter((c) => c.parent_id === card.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));

    const draft = fromProps ? null : getCardDraft(projectId, card.id);
    const isTopLevelTimeline = card.category === CATEGORY_TIMELINE && !card.parent_id;
    return (
      <CardEditor
        key={`${card.id}:${editorMode}`}
        card={card}
        initialMode={initialEditorMode}
        initialPickingColor={pickingColor}
        mode={editorMode}
        initialDraft={draft}
        autoFocusTitle={titleFocusCardId === card.id}
        chapters={timelineChapters}
        onJumpToChapter={(chapterId, draftPayload) => {
          if (!projectId) return;
          if (editorMode === 'edit' && !fromProps) {
            saveCardDraft(projectId, card.id, draftPayload);
          }
          navigate(`/p/${projectId}/write/${chapterId}`);
        }}
        onDraftChange={
          fromProps ? undefined : (next) => saveCardDraft(projectId, card.id, next)
        }
        onModeChange={(nextMode) => {
          if (nextMode === 'edit' && !fromProps && !draft) {
            // 一進編輯就記下「編輯中」，沒改字就切走，回來也仍是編輯畫面
            saveCardDraft(projectId, card.id, {
              title: card.title,
              content: card.content,
              color: formatCardColorForSave(card.color || DEFAULT_CARD_COLOR),
              ...(isTopLevelTimeline
                ? {
                    storyTime: card.storyTime ?? '',
                    chapterId: card.chapterId ?? null,
                  }
                : {}),
            });
          }
          setEditorMode(nextMode);
          if (nextMode === 'preview') {
            setTitleFocusCardId(null);
            setPickingColor(false);
          }
        }}
        layoutMode={layoutMode}
        savedNotice={savedNotice}
        subcards={cardSubcards}
        onSelectSubcard={(subId) => handleSelectCard(subId)}
        onMoreActions={() => setShowCardMenu(true)}
        onDelete={() => setConfirmDeleteCardId(card.id)}
        onSave={(patch) => {
          if (projectId) {
            // 按「完成」才正式寫回這本書的這張卡片，寫回後清掉暫存
            actions.updateCard(projectId, card.id, patch);
            recordCardModified(card.id);
            setSavedNotice(savedCardToast(patch.title));
            if (!fromProps) clearCardDraft(projectId, card.id);
          }
        }}
        onDone={() => {
          setEditorMode('preview');
          setPickingColor(false);
        }}
        onCancel={() => {
          // 「取消」是明確放棄這次修改，連同暫存一起清掉
          if (!fromProps) clearCardDraft(projectId, card.id);
          setEditorMode('preview');
          setPickingColor(false);
        }}
      />
    );
  };

  // WO-144／WO-166：選目標分類
  const renderMoveSheet = () => {
    const moving = cards.find((c) => c.id === movingCardId);
    if (!moving) return null;
    return (
      <QuickIdeaMoveSheet
        open
        targets={categories
          .filter((c) => c.id !== moving.category)
          .map((c) => ({ id: c.id, name: c.name }))}
        note={cards.some((c) => c.parent_id === moving.id) ? CARD_MOVE_SUBCARDS_NOTE : undefined}
        onPick={handleMoveCardToCategory}
        onClose={() => setMovingCardId(null)}
      />
    );
  };

  // 更多動作彈出面板（⋯選單），以及從選單或清單列打開的改分類
  const renderCardActionSheet = () => {
    if (movingCardId !== null) return renderMoveSheet();
    if (!showCardMenu || !currentCard) return null;
    return (
      <div
        className="card-action-sheet-backdrop"
        role="presentation"
        onClick={() => setShowCardMenu(false)}
        data-testid="card-action-sheet-backdrop"
      >
        <div
          className="card-action-sheet"
          role="dialog"
          aria-modal="true"
          data-testid="card-action-sheet"
          onClick={(e) => e.stopPropagation()}
        >
          <h3 className="card-action-sheet-title">{EDIT_CARD_MORE}</h3>
          <button
            type="button"
            className="card-action-sheet-item"
            onClick={() => handleAddSubCard(currentCard.id)}
            data-testid="card-menu-add-subcard-btn"
          >
            <span>{ADD_SUBCARD_BUTTON}</span>
          </button>
          <button
            type="button"
            className="card-action-sheet-item"
            onClick={() => handleDuplicateCard(currentCard.id)}
            data-testid="card-menu-duplicate-btn"
          >
            <span>{DUPLICATE_CARD_BUTTON}</span>
          </button>
          <button
            type="button"
            className="card-action-sheet-item"
            onClick={() => {
              setShowCardMenu(false);
              setMovingCardId(currentCard.id);
            }}
            data-testid="card-menu-move-btn"
          >
            <span>{CARD_MENU_MOVE_CATEGORY}</span>
          </button>
          <button
            type="button"
            className="card-action-sheet-item card-action-sheet-delete"
            onClick={() => {
              setShowCardMenu(false);
              setConfirmDeleteCardId(currentCard.id);
            }}
            data-testid="card-menu-delete-btn"
          >
            <span>{DELETE_CARD_BUTTON}</span>
          </button>
          <button
            type="button"
            className="card-action-sheet-item card-action-sheet-cancel"
            onClick={() => setShowCardMenu(false)}
            data-testid="card-menu-cancel-btn"
          >
            {EDIT_CARD_CANCEL}
          </button>
        </div>
      </div>
    );
  };

  // 刪除確認對話框
  const renderDeleteConfirmDialog = () => {
    if (!confirmDeleteCardId || !targetConfirmCard) return null;
    return (
      <div
        className="card-delete-dialog-backdrop"
        role="presentation"
        onClick={() => setConfirmDeleteCardId(null)}
        data-testid="card-delete-dialog-backdrop"
      >
        <div
          className="card-delete-dialog-card dialog"
          role="dialog"
          aria-modal="true"
          data-testid="card-delete-dialog"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 className="card-delete-dialog-title">
            {deleteCardQuestion(targetConfirmCard.title)}
          </h2>
          {confirmSubcards.length > 0 && (
            <div className="card-delete-subcard-section" data-testid="card-delete-subcards-section">
              <p className="card-delete-subcard-alert" data-testid="delete-subcards-impact">
                {deleteSubcardsImpact(confirmSubcards.length)}
              </p>
              <ul className="card-delete-subcard-list" data-testid="delete-subcard-list">
                {confirmSubcards.map((sub) => (
                  <li key={sub.id}>{displayCardTitle(sub.title)}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="card-delete-dialog-hint">{TREE_UNDO_HINT}</p>
          <p className="card-delete-dialog-hint">
            {deletedCardsListHint(getDeviceName(layoutMode, pointerMode))}
          </p>
          <div className="card-delete-dialog-actions delete-actions">
            <button
              type="button"
              className="card-delete-dialog-btn card-delete-dialog-cancel button secondary keep"
              onClick={() => setConfirmDeleteCardId(null)}
              data-testid="cancel-delete-card-btn"
            >
              {KEEP_CARD_BUTTON}
            </button>
            <button
              type="button"
              className="card-delete-dialog-btn card-delete-dialog-confirm button danger"
              onClick={() => handleConfirmDelete(targetConfirmCard.id)}
              data-testid="confirm-delete-card-btn"
            >
              {CONFIRM_DELETE_BUTTON}
            </button>
          </div>
        </div>
      </div>
    );
  };

  // WO-167：「找回」外殼。資料集只做得到「最近刪除的卡片」，總頁只列這一列。
  const closeRecover = () => {
    setShowDeletedCards(false);
    setShowRecoverHub(false);
  };
  const renderRecoverOverlay = () => {
    if (!showDeletedCards && !showRecoverHub) return null;
    return (
      <RecoverFocusScope view={showDeletedCards ? 'list' : 'hub'}>
        {renderRecoverSheet()}
      </RecoverFocusScope>
    );
  };
  const renderRecoverSheet = () => {
    if (showDeletedCards) {
      return (
        <RecoverSheet
          title={RECOVER_LIST_TITLES.cards}
          testId="recover-cards-sheet"
          layoutMode={layoutMode}
          onBack={() => {
            setShowDeletedCards(false);
            setShowRecoverHub(true);
          }}
          onClose={closeRecover}
        >
          <DeletedCardsList
            embedded
            deletedCards={deletedCards}
            categories={categories}
            onRestore={handleRestoreFromList}
            device={getDeviceName(layoutMode, pointerMode)}
            layoutMode={layoutMode}
          />
        </RecoverSheet>
      );
    }
    if (showRecoverHub) {
      return (
        <RecoverSheet layoutMode={layoutMode} onClose={closeRecover}>
          <RecoverHub
            tab="deleted"
            counts={{ cards: deletedCards.length }}
            onTab={() => undefined}
            onPick={() => {
              setShowRecoverHub(false);
              setShowDeletedCards(true);
            }}
          />
        </RecoverSheet>
      );
    }
    return null;
  };

  // 10 秒復原 Toast
  const renderUndoToast = () => {
    if (!undoState) return null;
    return (
      <div className="card-undo-toast" data-testid="card-undo-toast">
        <p className="card-undo-spoken" role="status" data-testid="card-undo-toast-spoken">
          {undoToastSpoken(undoState.title)}
        </p>
        <div className="card-undo-toast-info" aria-hidden="true">
          <span className="card-undo-toast-title" data-testid="card-undo-toast-title">
            {undoState.title}
          </span>
          <span className="card-undo-toast-sub" data-testid="card-undo-toast-sub">
            {undoCountdownText(undoState.remainingSeconds)}
          </span>
        </div>
        <button
          type="button"
          className="card-undo-btn"
          onClick={handleUndo}
          aria-label={UNDO_BUTTON}
          data-testid="card-undo-btn"
        >
          <span aria-hidden="true">↺</span>
          <span>{UNDO_BUTTON}</span>
        </button>
      </div>
    );
  };

  /* =========================================================================
     版面 ④ 寬版（wide，≥1024）：三層並排（分類｜卡片清單｜卡片內容）
     ========================================================================= */
  if (layoutMode === 'wide') {
    const listCards = currentCategory ? cardListView.rows : [];

    return (
      <div className="page cards-page cards-wide-view" data-testid="cards-screen" data-layout="wide">
        {/* 第 1 欄：分類清單 */}
        <section
          className={`cards-col cards-col-categories${isOrganizingCategories ? ' is-organizing' : ''}`}
          data-testid="cards-col-categories"
        >
          {isOrganizingCategories ? (
            <CategoryManager
              categories={categories}
              cards={cards as FileCard[]}
              onMoveUp={handleMoveCategoryUp}
              onMoveDown={handleMoveCategoryDown}
              onRename={handleRenameCategory}
              onDelete={handleDeleteCategory}
              onAddCategory={handleAddCategory}
              onDone={() => {
                setIsOrganizingCategories(false);
                setOpenAddCategoryDialog(false);
              }}
              openAddDialog={openAddCategoryDialog}
              layoutMode="wide"
            />
          ) : (
            <>
              <header className="topbar">
                <h2>{CARDS_COLUMN_CATEGORIES}</h2>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              <div className="scroll-pane" key="category" {...placeMemory.bind('category')}>{renderCategoryList(selectedCategoryId)}</div>
            </>
          )}
        </section>

        {/* 第 2 欄：卡片清單或最近刪除清單 */}
        <section className="cards-col cards-col-list" data-testid="cards-col-list">
            <>
              <header className="topbar">
                <h2>{currentCategory ? currentCategory.name : CARDS_COLUMN_CARDS}</h2>
                {currentCategory && (
                  <>
                    <span className="cards-count-label">
                      {cardsCountLabel(countCardsInCategory(cards, currentCategory.id))}
                    </span>
                    {renderAddCardButton()}
                  </>
                )}
              </header>
              {renderTimelineViewSwitch()}
              {currentCategory && renderCardListToolbar()}
              <div className="scroll-pane" key={`list-${selectedCategoryId ?? ''}`} {...placeMemory.bind('list')}>
                {currentCategory ? (
                  renderCategoryCardsPane(listCards, selectedCardId)
                ) : (
                  <div className="cards-empty-state">
                    <p className="empty-note">{CARDS_EMPTY_CATEGORY_HINT}</p>
                  </div>
                )}
              </div>
            </>
        </section>

        {/* 第 3 欄：卡片內容（內容區限寬約 720） */}
        <section className="cards-col cards-col-detail" data-testid="cards-col-detail">
          <header className="topbar">
            <h2>{CARDS_COLUMN_CONTENT}</h2>
          </header>
          <div className="scroll-pane card-detail-pane" key={`preview-${selectedCardId ?? ''}`} {...placeMemory.bind('preview')}>
            {!showDeletedCards && currentCard ? (
              renderCardDetail(currentCard)
            ) : (
              <div className="cards-empty-state">
                <p className="empty-note">{CARDS_EMPTY_CARD_HINT}</p>
              </div>
            )}
          </div>
        </section>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderRecoverOverlay()}
        {renderUndoToast()}
        {renderCardDragGhost()}
      </div>
    );
  }

  /* =========================================================================
     版面 ③ 中等（medium，600–1023）：兩欄並排（左欄分類、右欄卡片清單/內容）
     ========================================================================= */
  if (layoutMode === 'medium') {
    const listCards = currentCategory ? cardListView.rows : [];

    return (
      <div className="page cards-page cards-medium-view" data-testid="cards-screen" data-layout="medium">
        {/* 左欄：分類清單 */}
        <section
          className={`cards-col cards-col-categories${isOrganizingCategories ? ' is-organizing' : ''}`}
          data-testid="cards-col-categories"
        >
          {isOrganizingCategories ? (
            <CategoryManager
              categories={categories}
              cards={cards as FileCard[]}
              onMoveUp={handleMoveCategoryUp}
              onMoveDown={handleMoveCategoryDown}
              onRename={handleRenameCategory}
              onDelete={handleDeleteCategory}
              onAddCategory={handleAddCategory}
              onDone={() => {
                setIsOrganizingCategories(false);
                setOpenAddCategoryDialog(false);
              }}
              openAddDialog={openAddCategoryDialog}
              layoutMode="medium"
            />
          ) : (
            <>
              <header className="topbar">
                <h1>{CARDS_HEADING}</h1>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              <div className="scroll-pane" key="category" {...placeMemory.bind('category')}>{renderCategoryList(selectedCategoryId)}</div>
            </>
          )}
        </section>

        {/* 右欄：卡片內容、卡片清單或最近刪除 */}
        <section className="cards-col cards-col-main" data-testid="cards-col-main">
          {currentCard ? (
            <>
              <header className="topbar">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={BACK_TO_CARDS_ARIA}
                  onClick={handleBackToCards}
                >
                  <BackIcon />
                </button>
                <h2>{currentCategory?.name ?? CARDS_HEADING}</h2>
              </header>
              <div className="scroll-pane card-detail-pane" key={`preview-${selectedCardId ?? ''}`} {...placeMemory.bind('preview')}>{renderCardDetail(currentCard)}</div>
            </>
          ) : currentCategory ? (
            <>
              <header className="topbar">
                <h2>{currentCategory.name}</h2>
                <span className="cards-count-label">
                  {cardsCountLabel(countCardsInCategory(cards, currentCategory.id))}
                </span>
                {renderAddCardButton()}
              </header>
              {renderTimelineViewSwitch()}
              {renderCardListToolbar()}
              <div className="scroll-pane" key={`list-${selectedCategoryId ?? ''}`} {...placeMemory.bind('list')}>
                {renderCategoryCardsPane(listCards, selectedCardId)}
              </div>
            </>
          ) : (
            <>
              <header className="topbar">
                <h2>{CARDS_COLUMN_CARDS}</h2>
              </header>
              <div className="scroll-pane cards-empty-state">
                <p className="empty-note">{CARDS_EMPTY_CATEGORY_HINT}</p>
              </div>
            </>
          )}
        </section>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderRecoverOverlay()}
        {renderUndoToast()}
        {renderCardDragGhost()}
      </div>
    );
  }

  /* =========================================================================
     版面 ② 手機橫拿（phone-landscape）：左側抽屜（讓位），正文讓位
     ========================================================================= */
  if (layoutMode === 'phone-landscape') {
    const listCards = currentCategory ? cardListView.rows : [];

    const handleCloseDrawer = () => {
      // WO-65：收起資料集抽屜就是回寫作，回到記住的那一章與位置
      navigate(projectId ? writeReturnPath(projectId, project.nodes) : '/');
    };

    return (
      <div
        className="page cards-page cards-landscape-view"
        data-testid="cards-screen"
        data-layout="phone-landscape"
      >
        <aside
          className={`cards-drawer-pane${editorMode === 'edit' || isOrganizingCategories ? ' is-full-width' : ''}`}
          data-testid="cards-drawer"
        >
          {isOrganizingCategories ? (
            <CategoryManager
              categories={categories}
              cards={cards as FileCard[]}
              onMoveUp={handleMoveCategoryUp}
              onMoveDown={handleMoveCategoryDown}
              onRename={handleRenameCategory}
              onDelete={handleDeleteCategory}
              onAddCategory={handleAddCategory}
              onDone={() => {
                setIsOrganizingCategories(false);
                setOpenAddCategoryDialog(false);
              }}
              openAddDialog={openAddCategoryDialog}
              layoutMode="phone-landscape"
            />
          ) : currentCard ? (
            <>
              <header className="topbar writing-cards-header">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={BACK_TO_CARDS_ARIA}
                  onClick={handleBackToCards}
                >
                  <BackIcon />
                </button>
                <h2 className="writing-cards-title">
                  <span className="writing-cards-badge">{CARDS_HEADING}</span>
                  <span className="writing-cards-sep">·</span>
                  <span>{currentCategory?.name ?? CARDS_HEADING}</span>
                </h2>
                <button
                  type="button"
                  className="icon-button writing-cards-close"
                  aria-label={CLOSE_CARDS_ARIA}
                  onClick={handleCloseDrawer}
                  data-testid="close-cards-drawer"
                >
                  <CloseIcon />
                </button>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              <div className="scroll-pane card-detail-pane" key={`preview-${selectedCardId ?? ''}`} {...placeMemory.bind('preview')}>{renderCardDetail(currentCard)}</div>
            </>
          ) : currentCategory ? (
            <>
              <header className="topbar writing-cards-header">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={BACK_TO_CATEGORIES_ARIA}
                  onClick={handleBackToCategories}
                >
                  <BackIcon />
                </button>
                <h2 className="writing-cards-title">
                  <span className="writing-cards-badge">{CARDS_HEADING}</span>
                  <span className="writing-cards-sep">·</span>
                  <span>{currentCategory.name}</span>
                </h2>
                {renderAddCardButton()}
                <button
                  type="button"
                  className="icon-button writing-cards-close"
                  aria-label={CLOSE_CARDS_ARIA}
                  onClick={handleCloseDrawer}
                  data-testid="close-cards-drawer"
                >
                  <CloseIcon />
                </button>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              {renderTimelineViewSwitch()}
              {renderCardListToolbar()}
              <div className="scroll-pane" key={`list-${selectedCategoryId ?? ''}`} {...placeMemory.bind('list')}>
                {renderCategoryCardsPane(listCards, selectedCardId)}
              </div>
            </>
          ) : (
            <>
              <header className="topbar writing-cards-header">
                <div className="writing-cards-header-spacer" />
                <h2 className="writing-cards-title">{CARDS_HEADING}</h2>
                <button
                  type="button"
                  className="icon-button writing-cards-close"
                  aria-label={CLOSE_CARDS_ARIA}
                  onClick={handleCloseDrawer}
                  data-testid="close-cards-drawer"
                >
                  <CloseIcon />
                </button>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              <div className="scroll-pane" key="category" {...placeMemory.bind('category')}>{renderCategoryList(selectedCategoryId)}</div>
            </>
          )}
        </aside>

        {/* 右側正文讓位區域（顯示本書真實內容，只能看不能改） */}
        <div className="cards-landscape-yield" data-testid="cards-landscape-yield">
          <div className="cards-manuscript-preview">
            {previewNode ? (
              <>
                <p className="hint cards-preview-heading" data-testid="cards-preview-heading">
                  {previewNode.title}
                </p>
                <div className="cards-preview-lead" data-testid="cards-preview-lead">
                  {previewNode.content}
                </div>
              </>
            ) : (
              <p className="hint cards-preview-empty" data-testid="cards-preview-empty">
                {CARDS_PREVIEW_EMPTY_HINT}
              </p>
            )}
          </div>
        </div>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderRecoverOverlay()}
        {renderUndoToast()}
        {renderCardDragGhost()}
      </div>
    );
  }

  /* =========================================================================
     版面 ① 手機直拿（phone-portrait）：整頁兩層（照現行架構）
     ========================================================================= */
  // 整理分類頁
  if (isOrganizingCategories) {
    return (
      <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
        <CategoryManager
          categories={categories}
          cards={cards as FileCard[]}
          onMoveUp={handleMoveCategoryUp}
          onMoveDown={handleMoveCategoryDown}
          onRename={handleRenameCategory}
          onDelete={handleDeleteCategory}
          onAddCategory={handleAddCategory}
          onDone={() => {
            setIsOrganizingCategories(false);
            setOpenAddCategoryDialog(false);
          }}
          openAddDialog={openAddCategoryDialog}
          layoutMode="phone-portrait"
        />
        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderRecoverOverlay()}
        {renderUndoToast()}
      </div>
    );
  }

  // 第三層：卡片內容檢視（先看排版、編輯、⋯選單、刪除確認）
  if (currentCard) {
    const categoryName =
      currentCategory?.name ??
      categories.find((c) => c.id === currentCard.category)?.name ??
      CARDS_HEADING;

    return (
      <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
        <header className="topbar">
          <button
            type="button"
            className="icon-button"
            aria-label={BACK_TO_CARDS_ARIA}
            onClick={handleBackToCards}
          >
            <BackIcon />
          </button>
          <h1>{categoryName}</h1>
        </header>

        {isSampleNotice && (
          <div className="cards-file-notice" data-testid="cards-file-notice">
            {SAMPLE_CARDS_NOTICE}
          </div>
        )}

        <div className="scroll-pane card-detail-pane" key={`preview-${selectedCardId ?? ''}`} {...placeMemory.bind('preview')}>{renderCardDetail(currentCard)}</div>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderRecoverOverlay()}
        {renderUndoToast()}
      </div>
    );
  }

  // 第二層：分類下的卡片清單
  if (currentCategory) {
    const rows = cardListView.rows;

    return (
      <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
        <header className="topbar">
          <button
            type="button"
            className="icon-button"
            aria-label={BACK_TO_CATEGORIES_ARIA}
            onClick={handleBackToCategories}
          >
            <BackIcon />
          </button>
          <h1>{currentCategory.name}</h1>
          {renderAddCardButton()}
        </header>

        {isSampleNotice && (
          <div className="cards-file-notice" data-testid="cards-file-notice">
            {SAMPLE_CARDS_NOTICE}
          </div>
        )}

        {renderTimelineViewSwitch()}
        {renderCardListToolbar()}

        <div className="scroll-pane" key={`list-${selectedCategoryId ?? ''}`} {...placeMemory.bind('list')}>{renderCategoryCardsPane(rows, selectedCardId)}</div>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderRecoverOverlay()}
        {renderUndoToast()}
        {renderCardDragGhost()}
      </div>
    );
  }

  // 第一層：分類清單（含最下方「最近刪除」入口）
  return (
    <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
      <header className="topbar">
        <h1>{CARDS_HEADING}</h1>
      </header>

      {isSampleNotice && (
        <div className="cards-file-notice" data-testid="cards-file-notice">
          {SAMPLE_CARDS_NOTICE}
        </div>
      )}

      <div className="scroll-pane" key="category" {...placeMemory.bind('category')}>{renderCategoryList(selectedCategoryId)}</div>

      {renderCardActionSheet()}
      {renderDeleteConfirmDialog()}
      {renderRecoverOverlay()}
      {renderUndoToast()}
    </div>
  );
}
