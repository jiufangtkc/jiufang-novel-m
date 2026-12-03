import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BackIcon, ChevronIcon, CloseIcon, FolderIcon, PencilIcon } from '../components/Icons';
import { ManuscriptNotFound } from '../components/ManuscriptNotFound';
import { StatusBadge } from '../components/StatusBadge';
import {
  OVERVIEW_BACK,
  OVERVIEW_CONNECT_EVENT,
  OVERVIEW_EVENT_EMPTY_TIME,
  OVERVIEW_GO_TIMELINE,
  OVERVIEW_GO_WRITE,
  OVERVIEW_LAST_PLACE,
  OVERVIEW_LINK_EVENT_MISSING,
  OVERVIEW_LINK_REJECTED,
  OVERVIEW_NO_CHAPTERS_BODY,
  OVERVIEW_NO_CHAPTERS_TITLE,
  OVERVIEW_NO_EVENTS,
  OVERVIEW_NO_EVENTS_DISMISS,
  OVERVIEW_REGION_ARIA,
  OVERVIEW_TITLE,
  OVERVIEW_UNDO,
  OVERVIEW_UNDO_NOTICE_CHANGED,
  OVERVIEW_UNDO_NOTICE_MISSING,
  OVERVIEW_UNDO_NOTICE_ORIGIN_GONE,
  OVERVIEW_UNDO_REGION_ARIA,
  OVERVIEW_VIEW_CHAPTERS,
  OVERVIEW_VIEW_FULL,
  OVERVIEW_VIEW_SWITCH_ARIA,
  OVERVIEW_WRITE_VOLUME_SUMMARY,
  overviewEditSummaryAria,
  overviewEventCount,
  overviewEventsAria,
  overviewLinkNotice,
  overviewMoreEvents,
  overviewOpenAria,
  overviewStoryPosition,
  overviewToggleAria,
  overviewVolumeStats,
  overviewWords,
} from '../copy/overviewCopy';
import { OUTLINE_EMPTY_SUMMARY, OUTLINE_WRITE_SUMMARY } from '../copy/outlineCopy';
import { createOutlineMemo, type OutlineMemo } from '../domain/chapterOutline';
import {
  buildEventIndex,
  buildOverviewModel,
  buildPanelSections,
  overviewColumns,
  overviewPanelPlacement,
  resolveLastPlaceChapter,
  shouldLeaveOverview,
  shouldRedirectOnEnter,
  type LinkSnapshot,
  type OverviewChapter,
  type OverviewScene,
  type OverviewSection,
} from '../domain/overview';
import { useLayout } from '../layout';
import { readWritePlace, writeReturnPath } from '../state/navMemory';
import { applyChapterLink, applyUndoLink } from '../state/overviewLink';
import { getProjectCards, useProject, useSample } from '../state/sampleStore';
import { selectCards } from './overviewCards';
import { anchorForOpen, planEntry, type ChapterCardRect } from './overviewEntry';
import { SummaryEditor } from './OutlinePane';
import { OverviewEventPanel } from './OverviewEventPanel';
import {
  loadOverviewPrefs,
  localStoreOrNull,
  saveOverviewPrefs,
  toggleCollapsed,
  type OverviewPrefs,
  type OverviewView,
} from './overviewPrefs';
import { hasOpenDialog } from './saveShortcuts';
import { saveTreeTab, sessionStoreOrNull } from './treeTab';
import './overviewScreen.css';

/** 視窗寬度（離開條件、欄數、面板形式都只看它）。沒有 window 時當作電腦寬度。 */
function useWindowWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return width;
}

function findCard(root: HTMLElement, chapterId: string): HTMLElement | null {
  const list = root.querySelectorAll<HTMLElement>('[data-chapter-id]');
  for (const element of Array.from(list)) if (element.dataset.chapterId === chapterId) return element;
  return null;
}

function scrollToChapter(root: HTMLElement, chapterId: string, block: 'start' | 'center'): boolean {
  const element = findCard(root, chapterId);
  if (!element) return false;
  const offset = block === 'center' ? (root.clientHeight - element.offsetHeight) / 2 : 12;
  root.scrollTop = Math.max(0, element.offsetTop - offset);
  return true;
}

interface Notice {
  text: string;
  snapshot: LinkSnapshot | null;
}

interface SummaryBlockProps {
  id: string;
  title: string;
  ownSummary: string;
  summary: OverviewChapter['summary'];
  kind: 'volume' | 'chapter';
  editing: boolean;
  onEdit: (id: string) => void;
  onSave: (id: string, text: string) => void;
  onClose: (id: string) => void;
}

function SummaryBlock({ id, title, ownSummary, summary, kind, editing, onEdit, onSave, onClose }: SummaryBlockProps) {
  if (editing) {
    return (
      <SummaryEditor
        title={title}
        initial={ownSummary}
        onSave={(text) => onSave(id, text)}
        onClose={() => onClose(id)}
      />
    );
  }
  if (summary.kind === 'empty') {
    return (
      <button
        type="button"
        className={kind === 'volume' ? 'overview-summary is-empty is-volume' : 'overview-summary is-empty'}
        data-testid={`overview-summary-${id}`}
        data-summary-kind="empty"
        aria-label={overviewEditSummaryAria(title)}
        onClick={() => onEdit(id)}
      >
        {kind === 'volume' ? (
          <span className="overview-write-hint">{OVERVIEW_WRITE_VOLUME_SUMMARY}</span>
        ) : (
          <>
            <span className="overview-empty-text">{OUTLINE_EMPTY_SUMMARY}</span>
            <span className="overview-write-hint">{OUTLINE_WRITE_SUMMARY}</span>
          </>
        )}
      </button>
    );
  }
  return (
    <button
      type="button"
      className={summary.kind === 'own' ? 'overview-summary is-own' : 'overview-summary is-preview'}
      data-testid={`overview-summary-${id}`}
      data-summary-kind={summary.kind}
      aria-label={overviewEditSummaryAria(title)}
      onClick={() => onEdit(id)}
    >
      <span className="overview-summary-text">{summary.text}</span>
    </button>
  );
}

interface SceneRowProps {
  scene: OverviewScene;
  editing: boolean;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onSave: (id: string, text: string) => void;
  onClose: (id: string) => void;
}

function SceneRow({ scene, editing, onOpen, onEdit, onSave, onClose }: SceneRowProps) {
  return (
    <li className="overview-scene" data-testid={`overview-scene-${scene.id}`}>
      <div className="overview-scene-line">
        <button
          type="button"
          className="overview-scene-main"
          data-testid={`overview-open-${scene.id}`}
          aria-label={overviewOpenAria(scene.title)}
          onClick={() => onOpen(scene.id)}
        >
          <span className="overview-scene-head">
            <span className="overview-scene-title">{scene.title}</span>
            {scene.progress ? <StatusBadge code={scene.progress} /> : null}
            <span className="overview-words">{overviewWords(scene.words)}</span>
          </span>
          <span className={scene.summary.kind === 'empty' ? 'overview-scene-summary is-empty' : 'overview-scene-summary'}>
            {scene.summary.kind === 'empty' ? OUTLINE_EMPTY_SUMMARY : scene.summary.text}
          </span>
        </button>
        <button
          type="button"
          className="overview-scene-edit"
          data-testid={`overview-scene-edit-${scene.id}`}
          aria-label={overviewEditSummaryAria(scene.title)}
          onClick={() => onEdit(scene.id)}
        >
          <PencilIcon size={18} />
        </button>
      </div>
      {editing ? (
        <SummaryEditor
          title={scene.title}
          initial={scene.ownSummary}
          onSave={(text) => onSave(scene.id, text)}
          onClose={() => onClose(scene.id)}
        />
      ) : null}
    </li>
  );
}

interface ChapterCardProps {
  chapter: OverviewChapter;
  view: OverviewView;
  hasEvents: boolean;
  isLast: boolean;
  selected: boolean;
  /** 只有屬於這張卡的正在編輯的節點才會傳進來，其他卡不會因為編輯而重畫。 */
  editingId: string | null;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onSave: (id: string, text: string) => void;
  onClose: (id: string) => void;
  onOpenPanel: (chapterId: string) => void;
}

const ChapterCard = memo(function ChapterCard({
  chapter,
  view,
  hasEvents,
  isLast,
  selected,
  editingId,
  onOpen,
  onEdit,
  onSave,
  onClose,
  onOpenPanel,
}: ChapterCardProps) {
  const className = ['overview-card', isLast ? 'is-last-place' : '', selected ? 'is-selected' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <li className={className} data-chapter-id={chapter.id} data-testid={`overview-card-${chapter.id}`}>
      {isLast ? (
        <span className="overview-last-tag" data-testid="overview-last-place">
          {OVERVIEW_LAST_PLACE}
        </span>
      ) : null}
      <div className="overview-card-head">
        <button
          type="button"
          className="overview-card-title"
          data-testid={`overview-open-${chapter.id}`}
          aria-label={overviewOpenAria(chapter.title)}
          onClick={() => onOpen(chapter.id)}
        >
          {chapter.title}
        </button>
        {chapter.progress ? <StatusBadge code={chapter.progress} /> : null}
        <span className="overview-words" data-testid={`overview-words-${chapter.id}`}>
          {overviewWords(chapter.words)}
        </span>
      </div>
      <SummaryBlock
        id={chapter.id}
        title={chapter.title}
        ownSummary={chapter.ownSummary}
        summary={chapter.summary}
        kind="chapter"
        editing={editingId === chapter.id}
        onEdit={onEdit}
        onSave={onSave}
        onClose={onClose}
      />
      {view === 'full' && chapter.scenes.length > 0 ? (
        <ul className="overview-scenes">
          {chapter.scenes.map((scene) => (
            <SceneRow
              key={scene.id}
              scene={scene}
              editing={editingId === scene.id}
              onOpen={onOpen}
              onEdit={onEdit}
              onSave={onSave}
              onClose={onClose}
            />
          ))}
        </ul>
      ) : null}
      {hasEvents ? (
        chapter.events.total > 0 ? (
          <button
            type="button"
            className="overview-events"
            data-testid={`overview-events-${chapter.id}`}
            aria-label={overviewEventsAria(chapter.title)}
            onClick={() => onOpenPanel(chapter.id)}
          >
            <span className="overview-events-title">{overviewEventCount(chapter.events.total)}</span>
            {chapter.events.items.map((event) => (
              <span key={event.id} className="overview-event-item">
                <span className="overview-event-pos">{overviewStoryPosition(event.storyPosition)}</span>
                <span className="overview-event-name">{event.title}</span>
                <span className={event.storyTime === '' ? 'overview-event-time is-empty' : 'overview-event-time'}>
                  {event.storyTime === '' ? OVERVIEW_EVENT_EMPTY_TIME : event.storyTime}
                </span>
              </span>
            ))}
            {chapter.events.more > 0 ? (
              <span className="overview-events-more">{overviewMoreEvents(chapter.events.more)}</span>
            ) : null}
          </button>
        ) : (
          <button
            type="button"
            className="overview-events is-connect"
            data-testid={`overview-events-${chapter.id}`}
            aria-label={overviewEventsAria(chapter.title)}
            onClick={() => onOpenPanel(chapter.id)}
          >
            {OVERVIEW_CONNECT_EVENT}
          </button>
        )
      ) : null}
    </li>
  );
});

interface SectionViewProps {
  section: OverviewSection;
  collapsed: boolean;
  cols: number;
  view: OverviewView;
  hasEvents: boolean;
  lastPlaceId: string | null;
  panelChapterId: string | null;
  editingId: string | null;
  editingOwner: ReadonlyMap<string, string>;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onSave: (id: string, text: string) => void;
  onClose: (id: string) => void;
  onOpenPanel: (chapterId: string) => void;
}

function SectionView(props: SectionViewProps) {
  const { section, collapsed, cols, view, hasEvents, lastPlaceId, panelChapterId, editingId, editingOwner } = props;
  const isVolume = section.kind === 'volume';
  const owner = editingId ? editingOwner.get(editingId) : undefined;
  return (
    <section className="overview-section" data-testid={`overview-section-${section.id}`}>
      {isVolume ? (
        <header className="overview-volume">
          <button
            type="button"
            className="overview-volume-toggle"
            data-testid={`overview-toggle-${section.id}`}
            aria-expanded={!collapsed}
            aria-label={overviewToggleAria(section.title, !collapsed)}
            onClick={() => props.onToggle(section.id)}
          >
            <ChevronIcon expanded={!collapsed} size={16} />
            <span className="tree-icon type-folder" aria-hidden="true">
              <FolderIcon size={16} />
            </span>
            <span className="overview-volume-name">{section.title}</span>
          </button>
          <span className="overview-volume-stats" data-testid={`overview-stats-${section.id}`}>
            {overviewVolumeStats(section.chapterCount, section.words, section.eventCount)}
          </span>
          {!collapsed ? (
            <div className="overview-volume-summary">
              <SummaryBlock
                id={section.id}
                title={section.title}
                ownSummary={section.ownSummary}
                summary={
                  section.ownSummary === ''
                    ? { kind: 'empty', text: '' }
                    : { kind: 'own', text: section.ownSummary }
                }
                kind="volume"
                editing={editingId === section.id}
                onEdit={props.onEdit}
                onSave={props.onSave}
                onClose={props.onClose}
              />
            </div>
          ) : null}
        </header>
      ) : null}
      {!collapsed ? (
        <ul className="overview-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {section.chapters.map((chapter) => (
            <ChapterCard
              key={chapter.id}
              chapter={chapter}
              view={view}
              hasEvents={hasEvents}
              isLast={lastPlaceId === chapter.id}
              selected={panelChapterId === chapter.id}
              editingId={owner === chapter.id || editingId === chapter.id ? editingId : null}
              onOpen={props.onOpen}
              onEdit={props.onEdit}
              onSave={props.onSave}
              onClose={props.onClose}
              onOpenPanel={props.onOpenPanel}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * WO-149：俯瞰模式。卷是分段標題、章是卡片、幕是卡片裡的小列；章卡帶摘要與事件點。
 * 離開條件只看視窗寬度（< 600）；掛載之後不看 mode／高度／visualViewport 高度。
 * 只在這個路由存在時才計算；寫作頁輸入路徑不會碰到這裡。
 */
export function OverviewScreen() {
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const project = useProject(projectId);
  const { state, actions } = useSample();
  const { mode } = useLayout();
  const width = useWindowWidth();
  const [redirectOnEnter] = useState(() => shouldRedirectOnEnter(mode));
  const leftRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const memoRef = useRef<OutlineMemo | null>(null);
  if (!memoRef.current) memoRef.current = createOutlineMemo();

  const [panelChapterId, setPanelChapterId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const panelRef = useRef<string | null>(null);
  const editingRef = useRef<string | null>(null);
  const topChapterRef = useRef<string | null>(null);
  panelRef.current = panelChapterId;
  editingRef.current = editingId;

  const nodes = project?.nodes;
  const cards = useMemo(() => (project ? selectCards(project, state) : []), [project, state]);
  const eventIndex = useMemo(() => buildEventIndex(cards, nodes ?? []), [cards, nodes]);
  const model = useMemo(
    () => buildOverviewModel(nodes ?? [], eventIndex, memoRef.current!),
    [nodes, eventIndex],
  );
  const [lastPlaceId] = useState<string | null>(() => {
    try {
      return resolveLastPlaceChapter(project?.nodes ?? [], [
        readWritePlace(projectId)?.chapterId,
        project?.lastOpenedNodeId,
      ]);
    } catch {
      return null;
    }
  });
  // 進頁定位的決策（純函式 planEntry）：收合卷裡的上次寫作章會自動展開，anchor 用過就清。
  // 只在第一次算出，之後使用者自己收合就不會再被展開。
  const [entry] = useState(() => {
    const loaded = loadOverviewPrefs(localStoreOrNull(), projectId);
    return planEntry(
      loaded,
      model.sections.map((section) => ({ id: section.id, chapterIds: section.chapters.map((chapter) => chapter.id) })),
      lastPlaceId,
    );
  });
  const [prefs, setPrefs] = useState<OverviewPrefs>(entry.prefs);
  const prefsRef = useRef(prefs);
  const updatePrefs = useCallback(
    (next: OverviewPrefs) => {
      prefsRef.current = next;
      setPrefs(next);
      saveOverviewPrefs(localStoreOrNull(), projectId, next);
    },
    [projectId],
  );
  const chapterMap = useMemo(() => {
    const map = new Map<string, OverviewChapter>();
    for (const section of model.sections) for (const chapter of section.chapters) map.set(chapter.id, chapter);
    return map;
  }, [model]);
  // 正在編輯的節點（章、幕、卷）屬於哪一張章卡，讓不相干的卡不必重畫。
  const editingOwner = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, chapter] of chapterMap) {
      map.set(id, id);
      for (const scene of chapter.scenes) map.set(scene.id, id);
    }
    return map;
  }, [chapterMap]);

  const placement = overviewPanelPlacement(width);
  const panelChapter = panelChapterId ? (chapterMap.get(panelChapterId) ?? null) : null;
  const columns = overviewColumns(width, panelChapter !== null);
  const sections = useMemo(
    () => (panelChapter ? buildPanelSections(eventIndex, panelChapter.id) : null),
    [eventIndex, panelChapter],
  );

  const leaveToOutline = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    saveTreeTab(sessionStoreOrNull(), projectId, 'outline');
    navigate(`/p/${projectId}/write`, { replace: true });
  }, [navigate, projectId]);

  // 進入當下是手機（含直接輸入網址）、或掛載之後寬度小於 600：回寫作頁的大綱分頁。
  useEffect(() => {
    if (redirectOnEnter || shouldLeaveOverview(width)) leaveToOutline();
  }, [redirectOnEnter, width, leaveToOutline]);

  const goWrite = useCallback(() => {
    if (prefsRef.current.anchor !== null) updatePrefs({ ...prefsRef.current, anchor: null });
    navigate(writeReturnPath(projectId, nodes ?? []));
  }, [navigate, projectId, nodes, updatePrefs]);
  const goWriteRef = useRef(goWrite);
  goWriteRef.current = goWrite;

  // Esc 逐層退：先關面板，再放棄正在改的摘要（由摘要框自己處理），最後離開。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (panelRef.current) {
        event.preventDefault();
        event.stopPropagation();
        setPanelChapterId(null);
        return;
      }
      if (editingRef.current) return;
      if (hasOpenDialog()) return;
      event.preventDefault();
      goWriteRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // 進入時捲到上次回來的位置（用過就清掉），沒有就捲到「上次寫到這裡」；決策已在 entry 算好。
  useLayoutEffect(() => {
    if (entry.changed) saveOverviewPrefs(localStoreOrNull(), projectId, entry.prefs);
    const root = scrollRef.current;
    const target = entry.target;
    if (!root || !target) return;
    if (scrollToChapter(root, target, entry.block)) {
      requestAnimationFrame(() => scrollToChapter(root, target, entry.block));
    }
    // 只在掛載時做一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 欄數改變（轉向、面板開關）後，對回目前最上面那一章。
  const lastColumns = useRef(columns);
  useEffect(() => {
    if (lastColumns.current === columns) return;
    lastColumns.current = columns;
    const root = scrollRef.current;
    const top = topChapterRef.current;
    if (root && top) scrollToChapter(root, top, 'start');
  }, [columns]);

  // 鍵盤升起：只用 visualViewport 留出空間，不看 mode。
  useEffect(() => {
    const viewport = window.visualViewport;
    const page = pageRef.current;
    if (!viewport || !page) return;
    const apply = () => {
      const hidden = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      page.style.setProperty('--overview-kb', `${hidden}px`);
    };
    apply();
    viewport.addEventListener('resize', apply);
    return () => viewport.removeEventListener('resize', apply);
  }, [project?.id]);

  // 提示列：數秒後自動消失。
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), notice.snapshot ? 10000 : 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const measureCards = useCallback((): { rects: ChapterCardRect[]; scrollTop: number } | null => {
    const root = scrollRef.current;
    if (!root) return null;
    const rects = Array.from(root.querySelectorAll<HTMLElement>('[data-chapter-id]')).map((element) => ({
      id: element.dataset.chapterId ?? '',
      offsetTop: element.offsetTop,
      offsetHeight: element.offsetHeight,
    }));
    return { rects, scrollTop: root.scrollTop };
  }, []);

  const scrollTimer = useRef<number | null>(null);
  const onScroll = useCallback(() => {
    if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => {
      const measured = measureCards();
      if (!measured) return;
      const top = anchorForOpen(measured.rects, measured.scrollTop, null);
      if (top) topChapterRef.current = top;
    }, 150);
  }, [measureCards]);
  useEffect(
    () => () => {
      if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current);
    },
    [],
  );

  const openNode = useCallback(
    (id: string) => {
      // 離頁前當下立刻量一次最上方章，不依賴 150 毫秒後才更新的記憶值。
      const measured = measureCards();
      const anchor = anchorForOpen(measured ? measured.rects : null, measured ? measured.scrollTop : 0, topChapterRef.current);
      topChapterRef.current = anchor;
      updatePrefs({ ...prefsRef.current, anchor });
      navigate(`/p/${projectId}/write/${id}`);
    },
    [navigate, projectId, updatePrefs, measureCards],
  );
  const onEdit = useCallback((id: string) => setEditingId(id), []);
  const onClose = useCallback(
    (id: string) => setEditingId((current) => (current === id ? null : current)),
    [],
  );
  const onSave = useCallback(
    (id: string, text: string) => actions.setSceneSummary(projectId, id, text),
    [actions, projectId],
  );
  const onOpenPanel = useCallback((chapterId: string) => setPanelChapterId(chapterId), []);
  const onToggle = useCallback(
    (id: string) => updatePrefs(toggleCollapsed(prefsRef.current, id)),
    [updatePrefs],
  );

  const doLink = (eventId: string, target: string | null) => {
    const plan = applyChapterLink(
      actions,
      projectId,
      cards,
      nodes ?? [],
      eventId,
      target,
      undefined,
      getProjectCards(state, projectId),
    );
    if (!plan.ok) {
      if (plan.reason === 'chapter-missing') setNotice({ text: OVERVIEW_LINK_REJECTED, snapshot: null });
      else if (plan.reason === 'card-missing' || plan.reason === 'no-event') {
        setNotice({ text: OVERVIEW_LINK_EVENT_MISSING, snapshot: null });
      }
      return;
    }
    const eventTitle = eventIndex.events.find((event) => event.id === eventId)?.title ?? '';
    const chapterTitle = target ? (chapterMap.get(target)?.title ?? '') : '';
    setNotice({ text: overviewLinkNotice(plan.snapshot.kind, eventTitle, chapterTitle), snapshot: plan.snapshot });
  };

  const undo = () => {
    if (!notice?.snapshot) return;
    const decision = applyUndoLink(actions, projectId, cards, nodes ?? [], notice.snapshot);
    if (decision.action === 'abandon') {
      setNotice({
        text: decision.reason === 'missing' ? OVERVIEW_UNDO_NOTICE_MISSING : OVERVIEW_UNDO_NOTICE_CHANGED,
        snapshot: null,
      });
    } else if (decision.notice === 'origin-gone') {
      setNotice({ text: OVERVIEW_UNDO_NOTICE_ORIGIN_GONE, snapshot: null });
    } else {
      setNotice(null);
    }
  };

  if (!project) {
    return (
      <div className="page overview-page" data-testid="overview-screen">
        <ManuscriptNotFound />
      </div>
    );
  }
  if (redirectOnEnter) return null;

  const hasEvents = model.eventTotal > 0;
  const collapsedSet = new Set(prefs.collapsed);
  const sideOpen = panelChapter !== null && placement === 'side';
  const panel =
    panelChapter && sections ? (
      <OverviewEventPanel
        chapterId={panelChapter.id}
        chapterTitle={panelChapter.title}
        sections={sections}
        chapterLabelOf={(id) => chapterMap.get(id)?.title ?? ''}
        placement={placement}
        onLink={(eventId) => doLink(eventId, panelChapter.id)}
        onUnlink={(eventId) => doLink(eventId, null)}
        onAddInTimeline={() => navigate(`/p/${projectId}/cards/timeline`)}
        onClose={() => setPanelChapterId(null)}
      />
    ) : null;

  return (
    <div
      ref={pageRef}
      className="page overview-page"
      role="region"
      aria-label={OVERVIEW_REGION_ARIA}
      data-testid="overview-screen"
      data-placement={placement}
      data-columns={columns}
    >
      <header className="topbar overview-topbar">
        <button type="button" className="overview-back" data-testid="overview-back" onClick={goWrite}>
          <BackIcon />
          <span>{OVERVIEW_BACK}</span>
        </button>
        <h1 className="overview-heading">
          {OVERVIEW_TITLE} <span className="overview-book-crumb">{project.title}</span>
        </h1>
        {!model.noChapters ? (
          <div className="overview-view-switch" role="group" aria-label={OVERVIEW_VIEW_SWITCH_ARIA}>
            <button
              type="button"
              aria-pressed={prefs.view === 'full'}
              data-testid="overview-view-full"
              onClick={() => updatePrefs({ ...prefs, view: 'full' })}
            >
              {OVERVIEW_VIEW_FULL}
            </button>
            <button
              type="button"
              aria-pressed={prefs.view === 'chapters'}
              data-testid="overview-view-chapters"
              onClick={() => updatePrefs({ ...prefs, view: 'chapters' })}
            >
              {OVERVIEW_VIEW_CHAPTERS}
            </button>
          </div>
        ) : null}
      </header>
      {!model.noChapters && !hasEvents && !bannerDismissed ? (
        <div className="overview-banner" role="note" data-testid="overview-no-events">
          <p>{OVERVIEW_NO_EVENTS}</p>
          <button
            type="button"
            className="overview-banner-go"
            data-testid="overview-go-timeline"
            onClick={() => navigate(`/p/${projectId}/cards/timeline`)}
          >
            {OVERVIEW_GO_TIMELINE}
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={OVERVIEW_NO_EVENTS_DISMISS}
            data-testid="overview-dismiss-no-events"
            onClick={() => setBannerDismissed(true)}
          >
            <CloseIcon />
          </button>
        </div>
      ) : null}
      <div className="overview-body">
        <div className="overview-scroll" ref={scrollRef} onScroll={onScroll} data-testid="overview-scroll">
          {model.noChapters ? (
            <div className="overview-empty" data-testid="overview-empty">
              <h2>{OVERVIEW_NO_CHAPTERS_TITLE}</h2>
              <p>{OVERVIEW_NO_CHAPTERS_BODY}</p>
              <button
                type="button"
                className="overview-panel-btn is-primary"
                data-testid="overview-go-write"
                onClick={() => navigate(`/p/${projectId}/write`)}
              >
                {OVERVIEW_GO_WRITE}
              </button>
            </div>
          ) : (
            model.sections.map((section) => (
              <SectionView
                key={section.id}
                section={section}
                collapsed={collapsedSet.has(section.id)}
                cols={columns}
                view={prefs.view}
                hasEvents={hasEvents}
                lastPlaceId={lastPlaceId}
                panelChapterId={panelChapter?.id ?? null}
                editingId={editingId}
                editingOwner={editingOwner}
                onToggle={onToggle}
                onOpen={openNode}
                onEdit={onEdit}
                onSave={onSave}
                onClose={onClose}
                onOpenPanel={onOpenPanel}
              />
            ))
          )}
        </div>
        {sideOpen ? panel : null}
      </div>
      {panelChapter && placement === 'bottom' ? panel : null}
      {notice ? (
        <div
          className={panelChapter && placement === 'bottom' ? 'overview-notice has-bottom-panel' : 'overview-notice'}
          role="status"
          aria-label={OVERVIEW_UNDO_REGION_ARIA}
          data-testid="overview-notice"
        >
          <span>{notice.text}</span>
          {notice.snapshot ? (
            <button type="button" className="overview-undo" data-testid="overview-undo" onClick={undo}>
              {OVERVIEW_UNDO}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
