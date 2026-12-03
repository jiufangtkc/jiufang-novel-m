/**
 * WO-149：俯瞰模式的純函式（不依賴 React，方便直接測）。
 *
 * - 摘要沿用 `ChapterNode.sceneSummary`（稿子檔 `chapters.scene_summary`）；
 * - 事件點沿用 `FileCard.chapterId`（附加表 `jiufangm_timeline_events.chapter_id`）；
 * - 本檔不寫任何資料、不新增欄位或資料表；連結變更交給既有的 `actions.updateCard`。
 */
import type { ChapterNode } from '../data/demo';
import { MEDIUM_MIN_WIDTH, WIDE_ONE_SIDE_MIN, type LayoutMode } from '../layout/layoutMode';
import { createOutlineMemo, normalizeSummary, summaryView, type OutlineMemo, type OutlineSummaryView } from './chapterOutline';
import type { NodeType, ProgressCode } from './labels';
import {
  collectAliveChapterIds,
  selectTopLevelTimelineCards,
  sortTimelineStoryCards,
  type TimelineCardInput,
} from './timeline';

/* ---------------- 導覽項目與入口 ---------------- */

export type NavItemId = 'write' | 'cards' | 'overview' | 'files' | 'stats' | 'settings';

const NAV_ITEMS_PHONE: readonly NavItemId[] = ['write', 'cards', 'files', 'stats', 'settings'];
const NAV_ITEMS_WIDE: readonly NavItemId[] = ['write', 'cards', 'overview', 'files', 'stats', 'settings'];

/** 俯瞰模式只在平板與電腦（沿用既有版面判斷）有入口；手機直拿、橫拿都沒有。 */
export function overviewAvailable(mode: LayoutMode): boolean {
  return mode === 'medium' || mode === 'wide';
}

/** 各版面的導覽項目與順序（單一來源）：手機五項，平板與電腦六項（俯瞰模式在資料集之後）。 */
export function navItemIds(mode: LayoutMode): readonly NavItemId[] {
  return overviewAvailable(mode) ? NAV_ITEMS_WIDE : NAV_ITEMS_PHONE;
}

/* ---------------- 進入與離開（只看寬度） ---------------- */

/**
 * 掛載之後要不要離開俯瞰模式：只有視窗寬度小於 600 才離開。
 * 不看 mode、不看高度、不看 visualViewport：鍵盤升起、畫面變矮（安卓平板橫拿可能被判成手機橫拿）不得被踢出。
 */
export function shouldLeaveOverview(width: number): boolean {
  return width < MEDIUM_MIN_WIDTH;
}

/** 進入當下（含直接輸入網址）：手機直拿或手機橫拿才導回寫作頁大綱分頁。 */
export function shouldRedirectOnEnter(mode: LayoutMode): boolean {
  return !overviewAvailable(mode);
}

/* ---------------- 欄數與面板形式（只用寬度） ---------------- */

export const OVERVIEW_CARD_MIN_WIDTH = 300;
export const OVERVIEW_CARD_GAP = 16;
/** 右側事件點面板寬度。 */
export const OVERVIEW_SIDE_PANEL_WIDTH = 380;
const OVERVIEW_PAGE_PADDING = 48;
const NAV_RAIL_WIDTH = 72;

export type OverviewPanelPlacement = 'side' | 'bottom';

/** 寬度 ≥ 1024 面板在右側，否則在底部。 */
export function overviewPanelPlacement(width: number): OverviewPanelPlacement {
  return width >= WIDE_ONE_SIDE_MIN ? 'side' : 'bottom';
}

/** 卡片牆欄數：卡片最窄 300，放得下就多放一欄；右側面板開著時少一欄寬度。至少 1 欄。 */
export function overviewColumns(width: number, sidePanelOpen: boolean): number {
  const rail = width >= WIDE_ONE_SIDE_MIN ? NAV_RAIL_WIDTH : 0;
  const panel = sidePanelOpen && overviewPanelPlacement(width) === 'side' ? OVERVIEW_SIDE_PANEL_WIDTH : 0;
  const available = width - rail - panel - OVERVIEW_PAGE_PADDING;
  const columns = Math.floor((available + OVERVIEW_CARD_GAP) / (OVERVIEW_CARD_MIN_WIDTH + OVERVIEW_CARD_GAP));
  return Math.max(1, columns);
}

/* ---------------- 事件點對應 ---------------- */

export interface OverviewEvent {
  readonly id: string;
  readonly title: string;
  readonly storyTime: string;
  /** 1 起算的故事順序。 */
  readonly storyPosition: number;
  /** 有效連到的章（沒連或章已不存在為 null）。 */
  readonly chapterId: string | null;
}

export interface EventIndex {
  /** 依故事順序的全部事件（只含頂層時間軸卡）。 */
  readonly events: readonly OverviewEvent[];
  readonly byChapter: ReadonlyMap<string, readonly OverviewEvent[]>;
  readonly unlinked: readonly OverviewEvent[];
  readonly total: number;
}

/** 每次卡片變動只建一次：章 id → 事件（依故事順序）。連到已不存在章的事件視為未連。 */
export function buildEventIndex(
  cards: readonly TimelineCardInput[],
  nodes: readonly ChapterNode[],
): EventIndex {
  const alive = collectAliveChapterIds(nodes);
  const sorted = sortTimelineStoryCards(cards);
  const events: OverviewEvent[] = [];
  const byChapter = new Map<string, OverviewEvent[]>();
  const unlinked: OverviewEvent[] = [];
  sorted.forEach((card, index) => {
    const linked = card.chapterId && alive.has(card.chapterId) ? card.chapterId : null;
    const event: OverviewEvent = {
      id: card.id,
      title: card.title,
      storyTime: (card.storyTime ?? '').trim(),
      storyPosition: index + 1,
      chapterId: linked,
    };
    events.push(event);
    if (linked) {
      const list = byChapter.get(linked);
      if (list) list.push(event);
      else byChapter.set(linked, [event]);
    } else {
      unlinked.push(event);
    }
  });
  return { events, byChapter, unlinked, total: events.length };
}

export const OVERVIEW_EVENT_PREVIEW_LIMIT = 3;

export interface ChapterEventsView {
  /** 卡片上列出的前 3 個。 */
  readonly items: readonly OverviewEvent[];
  readonly total: number;
  /** 被收起來的數量（「還有 N 個」）。 */
  readonly more: number;
}

export function chapterEventsView(events: readonly OverviewEvent[] | undefined): ChapterEventsView {
  const list = events ?? [];
  return {
    items: list.slice(0, OVERVIEW_EVENT_PREVIEW_LIMIT),
    total: list.length,
    more: Math.max(0, list.length - OVERVIEW_EVENT_PREVIEW_LIMIT),
  };
}

export interface PanelOtherItem {
  readonly event: OverviewEvent;
  /** 它目前連在哪一章。 */
  readonly chapterId: string;
}

export interface PanelSections {
  /** 已連到這章。 */
  readonly linked: readonly OverviewEvent[];
  /** 還沒連到任何章。 */
  readonly unlinked: readonly OverviewEvent[];
  /** 連在其他章。 */
  readonly other: readonly PanelOtherItem[];
}

export function buildPanelSections(index: EventIndex, chapterId: string): PanelSections {
  const other: PanelOtherItem[] = [];
  for (const event of index.events) {
    if (event.chapterId && event.chapterId !== chapterId) other.push({ event, chapterId: event.chapterId });
  }
  return {
    linked: index.byChapter.get(chapterId) ?? [],
    unlinked: index.unlinked,
    other,
  };
}

/* ---------------- 卡片牆資料 ---------------- */

export interface OverviewScene {
  readonly id: string;
  readonly title: string;
  readonly progress?: ProgressCode;
  readonly words: number;
  readonly ownSummary: string;
  readonly summary: OutlineSummaryView;
}

export interface OverviewChapter {
  readonly id: string;
  readonly title: string;
  readonly type: NodeType;
  readonly progress?: ProgressCode;
  /** 自己的正文加底下各幕，不含標題。 */
  readonly words: number;
  readonly ownSummary: string;
  readonly summary: OutlineSummaryView;
  readonly scenes: readonly OverviewScene[];
  readonly events: ChapterEventsView;
}

export interface OverviewSection {
  /** 卷 id；沒放在卷裡的章用 `loose-N`。 */
  readonly id: string;
  readonly kind: 'volume' | 'loose';
  readonly title: string;
  readonly ownSummary: string;
  readonly chapters: readonly OverviewChapter[];
  readonly chapterCount: number;
  readonly words: number;
  readonly eventCount: number;
}

export interface OverviewModel {
  readonly sections: readonly OverviewSection[];
  /** 依畫面順序的章 id。 */
  readonly chapterIds: readonly string[];
  readonly chapterCount: number;
  /** 時間軸上的事件總數（0 → 卡片不放事件點區塊，頁首下方出現說明）。 */
  readonly eventTotal: number;
  readonly noChapters: boolean;
}

function nodeWords(node: ChapterNode, memo: OutlineMemo): number {
  let total = node.type === 'folder' ? 0 : memo.words(node.id, node.content ?? '');
  for (const child of node.children ?? []) total += nodeWords(child, memo);
  return total;
}

function sceneOf(node: ChapterNode, memo: OutlineMemo): OverviewScene {
  const ownSummary = normalizeSummary(node.sceneSummary);
  const preview = ownSummary !== '' ? '' : memo.preview(node.id, node.content ?? '');
  return {
    id: node.id,
    title: node.title,
    ...(node.progress ? { progress: node.progress } : {}),
    words: nodeWords(node, memo),
    ownSummary,
    summary: summaryView(node.sceneSummary, preview),
  };
}

function collectScenes(node: ChapterNode, memo: OutlineMemo, out: OverviewScene[]): void {
  for (const child of node.children ?? []) {
    if (child.type === 'folder') continue;
    out.push(sceneOf(child, memo));
    collectScenes(child, memo, out);
  }
}

/**
 * 卷 → 章 → 幕分段（順序與目錄一致；已刪的節點本來就不在樹裡）。
 * 事件對應表由呼叫端用 `buildEventIndex` 建好傳入（每次卡片變動只建一次）。
 * 不看卷的展開狀態（目錄 `expanded` 與俯瞰的卷收合分開記）。
 */
export function buildOverviewModel(
  nodes: readonly ChapterNode[],
  index: EventIndex,
  memo: OutlineMemo = createOutlineMemo(),
): OverviewModel {
  const sections: OverviewSection[] = [];
  let looseCount = 0;
  let currentLoose: { chapters: OverviewChapter[] } | null = null;

  const makeChapter = (node: ChapterNode): OverviewChapter => {
    const ownSummary = normalizeSummary(node.sceneSummary);
    const preview = ownSummary !== '' ? '' : memo.preview(node.id, node.content ?? '');
    const scenes: OverviewScene[] = [];
    collectScenes(node, memo, scenes);
    return {
      id: node.id,
      title: node.title,
      type: node.type,
      ...(node.progress ? { progress: node.progress } : {}),
      words: nodeWords(node, memo),
      ownSummary,
      summary: summaryView(node.sceneSummary, preview),
      scenes,
      events: chapterEventsView(index.byChapter.get(node.id)),
    };
  };

  const finishSection = (
    id: string,
    kind: 'volume' | 'loose',
    title: string,
    ownSummary: string,
    chapters: OverviewChapter[],
  ): OverviewSection => ({
    id,
    kind,
    title,
    ownSummary,
    chapters,
    chapterCount: chapters.length,
    words: chapters.reduce((sum, chapter) => sum + chapter.words, 0),
    eventCount: chapters.reduce((sum, chapter) => sum + chapter.events.total, 0),
  });

  const flushLoose = () => {
    if (!currentLoose) return;
    looseCount += 1;
    sections.push(finishSection(`loose-${looseCount}`, 'loose', '', '', currentLoose.chapters));
    currentLoose = null;
  };

  const visit = (list: readonly ChapterNode[]) => {
    for (const node of list) {
      if (node.type === 'folder') {
        flushLoose();
        const chapters: OverviewChapter[] = [];
        const nestedFolders: ChapterNode[] = [];
        for (const child of node.children ?? []) {
          if (child.type === 'folder') nestedFolders.push(child);
          else chapters.push(makeChapter(child));
        }
        sections.push(finishSection(node.id, 'volume', node.title, normalizeSummary(node.sceneSummary), chapters));
        visit(nestedFolders);
      } else {
        if (!currentLoose) currentLoose = { chapters: [] };
        currentLoose.chapters.push(makeChapter(node));
      }
    }
    flushLoose();
  };
  visit(nodes);

  const chapterIds = sections.flatMap((section) => section.chapters.map((chapter) => chapter.id));
  return {
    sections,
    chapterIds,
    chapterCount: chapterIds.length,
    eventTotal: index.total,
    noChapters: chapterIds.length === 0,
  };
}

/* ---------------- 上次寫到這裡 ---------------- */

/**
 * 找「上次寫到這裡」的章：先看寫作記憶的章，沒有再看稿子記的最後開啟節點；
 * 是幕就取所屬章；節點不存在或是卷就略過；都沒有回 null（新稿沒有記憶不得報錯）。
 */
export function resolveLastPlaceChapter(
  nodes: readonly ChapterNode[],
  candidates: readonly (string | null | undefined)[],
): string | null {
  const parentChapter = (id: string): string | null => {
    const walk = (list: readonly ChapterNode[], chapterAbove: string | null): string | null => {
      for (const node of list) {
        const here = node.type === 'folder' ? chapterAbove : (chapterAbove ?? node.id);
        if (node.id === id) return node.type === 'folder' ? null : here;
        const found = walk(node.children ?? [], node.type === 'folder' ? null : here);
        if (found) return found;
      }
      return null;
    };
    return walk(nodes, null);
  };
  for (const candidate of candidates) {
    if (!candidate) continue;
    const chapterId = parentChapter(candidate);
    if (chapterId) return chapterId;
  }
  return null;
}

/* ---------------- 連結變更與復原 ---------------- */

export type LinkKind = 'link' | 'unlink' | 'move';

export interface LinkSnapshot {
  readonly cardId: string;
  /** 改前有效連到的章（沒連為 null）。 */
  readonly before: string | null;
  /** 改後的章。 */
  readonly after: string | null;
  readonly kind: LinkKind;
}

export type LinkRejectReason = 'no-event' | 'chapter-missing' | 'unchanged';

export type LinkPlan =
  | { readonly ok: true; readonly patch: { chapterId: string | null }; readonly snapshot: LinkSnapshot }
  | { readonly ok: false; readonly reason: LinkRejectReason };

function findTopEvent(cards: readonly TimelineCardInput[], cardId: string): TimelineCardInput | null {
  return selectTopLevelTimelineCards(cards).find((card) => card.id === cardId) ?? null;
}

/**
 * 計算連結變更（送出前驗證）：事件必須是頂層時間軸卡；目標必須是目前仍存在的「章」（不得是卷或幕）；
 * 目標為 null 代表取消連結。一個事件只有一個 chapterId，所以不可能同時出現在兩章。
 */
export function planLink(
  cards: readonly TimelineCardInput[],
  nodes: readonly ChapterNode[],
  cardId: string,
  targetChapterId: string | null,
): LinkPlan {
  const card = findTopEvent(cards, cardId);
  if (!card) return { ok: false, reason: 'no-event' };
  const alive = collectAliveChapterIds(nodes);
  const before = card.chapterId && alive.has(card.chapterId) ? card.chapterId : null;
  if (targetChapterId !== null && !alive.has(targetChapterId)) return { ok: false, reason: 'chapter-missing' };
  if ((card.chapterId ?? null) === targetChapterId) return { ok: false, reason: 'unchanged' };
  const kind: LinkKind = targetChapterId === null ? 'unlink' : before !== null && before !== targetChapterId ? 'move' : 'link';
  return {
    ok: true,
    patch: { chapterId: targetChapterId },
    snapshot: { cardId, before, after: targetChapterId, kind },
  };
}

export type UndoDecision =
  | { readonly action: 'restore'; readonly chapterId: string | null; readonly notice: 'origin-gone' | null }
  | { readonly action: 'abandon'; readonly reason: 'changed' | 'missing' };

/**
 * 復原（只復原最近一次）：
 * - 事件已不在 → 放棄；事件的連結在這段時間被別處改過（不等於改後值）→ 放棄，不覆蓋較新的修改；
 * - 改前那章在復原當下已不存在 → 改回「未連」並提示；否則改回改前的章。
 */
export function resolveUndo(
  cards: readonly TimelineCardInput[],
  nodes: readonly ChapterNode[],
  snapshot: LinkSnapshot,
): UndoDecision {
  const card = findTopEvent(cards, snapshot.cardId);
  if (!card) return { action: 'abandon', reason: 'missing' };
  if ((card.chapterId ?? null) !== snapshot.after) return { action: 'abandon', reason: 'changed' };
  if (snapshot.before === null) return { action: 'restore', chapterId: null, notice: null };
  const alive = collectAliveChapterIds(nodes);
  if (!alive.has(snapshot.before)) return { action: 'restore', chapterId: null, notice: 'origin-gone' };
  return { action: 'restore', chapterId: snapshot.before, notice: null };
}
