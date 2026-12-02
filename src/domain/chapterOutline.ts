/**
 * WO-148：大綱模式（章節摘要）的純函式。
 *
 * 注意：這裡只放「大綱畫面」要用的計算；`outline.ts` 是本機稿清單與樹列的存取，職責不同，不要混在一起。
 *
 * - 摘要存在既有欄位 `ChapterNode.sceneSummary`（稿子檔 `chapters.scene_summary`），不改 schema。
 * - 開頭預覽只在畫面層算，永遠不寫回 `sceneSummary`。
 */
import type { ChapterNode } from '../data/demo';
import type { NodeType, ProgressCode } from './labels';
import { countWords } from './wordCount';

/** 摘要字數上限（九方 2026-12-02 決-2；計字與全書相同，全形標點算字）。 */
export const OUTLINE_SUMMARY_LIMIT = 60;

/** 開頭預覽最多取到的字數（與摘要上限同一個數字，大約兩行）。 */
export const OUTLINE_PREVIEW_LIMIT = OUTLINE_SUMMARY_LIMIT;

/** 預覽被切斷時加在結尾的符號。 */
export const OUTLINE_PREVIEW_ELLIPSIS = '…';

const SENTENCE_END = new Set(['。', '！', '？', '!', '?']);

/** 存檔前整理摘要：段落換行改成一個空白，去掉首尾空白與換行。 */
export function normalizeSummary(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/[ \t　]*[\r\n]+[ \t　]*/g, ' ')
    .trim();
}

export function summaryWords(text: string | null | undefined): number {
  return countWords(normalizeSummary(text));
}

export function isSummaryWithinLimit(text: string | null | undefined, limit = OUTLINE_SUMMARY_LIMIT): boolean {
  return summaryWords(text) <= limit;
}

/**
 * 摘要能不能存的唯一判斷（輸入框、保存、資料層 reducer 都呼叫這一個）：
 * 新內容在上限以內可存；超過上限時，只要沒有比「目前已存的摘要」更長（刪短、改字）也可存；
 * 超過上限且比現有的更長才拒絕。這樣電腦版寫得較長的舊摘要可以慢慢刪短，每一次刪短都不會被打回。
 */
export function canSaveSummary(
  next: string | null | undefined,
  stored: string | null | undefined,
  limit = OUTLINE_SUMMARY_LIMIT,
): boolean {
  const nextWords = summaryWords(next);
  return nextWords <= limit || nextWords <= summaryWords(stored);
}

export interface SummaryInputResult {
  /** 輸入框接下來該顯示的文字。 */
  readonly text: string;
  /** 這次輸入是否因超過上限被拒絕（畫面要顯示「摘要最多 60 字」）。 */
  readonly rejected: boolean;
}

/**
 * 輸入框每次變動時的上限判斷：用 canSaveSummary，被拒絕就維持原本的文字。
 * `stored` 是目前已存的摘要；沒給就當作是變動前的文字。
 */
export function clampSummaryInput(
  previous: string,
  next: string,
  stored: string = previous,
  limit = OUTLINE_SUMMARY_LIMIT,
): SummaryInputResult {
  if (canSaveSummary(next, stored, limit)) return { text: next, rejected: false };
  return { text: previous, rejected: true };
}

/** 去掉開頭的空行與空白。 */
function stripLeadingBlank(text: string): string {
  return text.replace(/^[\s　]+/u, '');
}

/**
 * 該節點「自己的」正文開頭預覽（章不併入底下幕）。
 *
 * - 去掉開頭空行與首尾空白；空正文回空字串（畫面顯示「還沒寫摘要」）。
 * - 取到不超過 `limit` 字的開頭；盡量在句末標點（。！？）或換行處切斷（至少要取到一半，才不會只剩半句）。
 * - 有被切掉後面的內容時，結尾加「…」；整段正文都放得下則不加。
 * - 換行在預覽裡改成一個空白。
 */
export function openingPreview(content: string | null | undefined, limit = OUTLINE_PREVIEW_LIMIT): string {
  const text = stripLeadingBlank(content ?? '').replace(/[\s　]+$/u, '');
  if (text === '') return '';
  // 超過上限很多的長文只需要看開頭一小段。
  const chars = Array.from(text).slice(0, Math.max(limit * 3, limit + 8));
  const wholeLength = Array.from(text).length;

  // 找出字數不超過上限的最長開頭。
  let fit = 0;
  for (let end = 1; end <= chars.length; end += 1) {
    if (countWords(chars.slice(0, end).join('')) <= limit) fit = end;
    else if (end - fit > 4) break;
  }
  if (fit === 0) fit = 1;
  if (fit >= wholeLength) return collapseBreaks(chars.slice(0, fit).join(''));

  // 盡量在句末或換行處切斷。
  const minimum = Math.ceil(fit / 2);
  let cut = fit;
  for (let index = fit; index >= minimum; index -= 1) {
    const previousChar = chars[index - 1] ?? '';
    const nextChar = chars[index] ?? '';
    if (SENTENCE_END.has(previousChar) || nextChar === '\n' || nextChar === '\r') {
      cut = index;
      break;
    }
  }
  const head = collapseBreaks(chars.slice(0, cut).join('')).replace(/[\s　]+$/u, '');
  const rest = Array.from(text).slice(cut).join('');
  return hasMore(rest) ? `${head}${OUTLINE_PREVIEW_ELLIPSIS}` : head;
}

function hasMore(rest: string): boolean {
  return rest.replace(/[\s　]+/gu, '') !== '';
}

function collapseBreaks(text: string): string {
  return text.replace(/[ \t　]*[\r\n]+[ \t　]*/g, ' ');
}

/** 該節點要顯示哪一種摘要文字。 */
export type OutlineSummaryKind = 'own' | 'preview' | 'empty';

export interface OutlineSummaryView {
  readonly kind: OutlineSummaryKind;
  /** 要顯示的文字；kind 為 empty 時是空字串（畫面顯示「還沒寫摘要」）。 */
  readonly text: string;
}

export function summaryView(sceneSummary: string | null | undefined, preview: string): OutlineSummaryView {
  const own = normalizeSummary(sceneSummary);
  if (own !== '') return { kind: 'own', text: own };
  if (preview !== '') return { kind: 'preview', text: preview };
  return { kind: 'empty', text: '' };
}

export interface OutlineRow {
  readonly id: string;
  readonly type: NodeType;
  readonly title: string;
  /** 在大綱裡的縮排層級（卷底下的章是 1，章底下的幕是 2；沒放在卷裡的章是 0）。 */
  readonly depth: number;
  readonly parentId: string | null;
  readonly progress?: ProgressCode;
  /** 自寫摘要（已去首尾空白；沒有則為空字串）。 */
  readonly ownSummary: string;
  readonly summary: OutlineSummaryView;
  /** 章／幕：自己的正文加底下各幕，不含標題；卷：底下全部加總。 */
  readonly words: number;
  /** 只有卷會用到：目前是展開還是收合。 */
  readonly expanded: boolean;
  readonly hasChildren: boolean;
}

/** 以節點 id 加內容做記憶，避免每次畫面更新都重算整棵樹。 */
export interface OutlineMemo {
  words(id: string, content: string): number;
  preview(id: string, content: string): string;
}

export function createOutlineMemo(
  count: (text: string) => number = countWords,
  makePreview: (content: string) => string = openingPreview,
): OutlineMemo {
  const wordCache = new Map<string, { content: string; value: number }>();
  const previewCache = new Map<string, { content: string; value: string }>();
  return {
    words(id, content) {
      const hit = wordCache.get(id);
      if (hit && hit.content === content) return hit.value;
      const value = count(content);
      wordCache.set(id, { content, value });
      return value;
    },
    preview(id, content) {
      const hit = previewCache.get(id);
      if (hit && hit.content === content) return hit.value;
      const value = makePreview(content);
      previewCache.set(id, { content, value });
      return value;
    },
  };
}

function nodeWords(node: ChapterNode, memo: OutlineMemo): number {
  const own = node.type === 'folder' ? 0 : memo.words(node.id, node.content ?? '');
  let total = own;
  for (const child of node.children ?? []) total += nodeWords(child, memo);
  return total;
}

/**
 * 依目錄樹順序（卷 → 章 → 幕）攤成大綱列。
 * 收合的卷底下不列出；章底下的幕一律列出（大綱是用來俯瞰）。
 * 已刪除的節點本來就不在樹裡，所以不會出現。
 */
export function buildOutlineRows(
  nodes: readonly ChapterNode[],
  memo: OutlineMemo = createOutlineMemo(),
): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const visit = (list: readonly ChapterNode[], depth: number, parentId: string | null) => {
    for (const node of list) {
      const children = node.children ?? [];
      const expanded = node.expanded !== false;
      const ownSummary = normalizeSummary(node.sceneSummary);
      const preview =
        node.type === 'folder' || ownSummary !== '' ? '' : memo.preview(node.id, node.content ?? '');
      rows.push({
        id: node.id,
        type: node.type,
        title: node.title,
        depth,
        parentId,
        ...(node.progress ? { progress: node.progress } : {}),
        ownSummary,
        summary: summaryView(node.sceneSummary, preview),
        words: nodeWords(node, memo),
        expanded,
        hasChildren: children.length > 0,
      });
      if (node.type === 'folder' && !expanded) continue;
      visit(children, depth + 1, node.id);
    }
  };
  visit(nodes, 0, null);
  return rows;
}

/** 這份稿子有沒有任何章或幕（沒有就顯示說明文字）。 */
export function hasOutlineChapters(nodes: readonly ChapterNode[]): boolean {
  return nodes.some((node) => node.type !== 'folder' || hasOutlineChapters(node.children ?? []));
}
