import type { Token, Tokens } from 'marked';
import { parseCardMarkdown } from '../components/cardMarkdown';
import {
  DATASET_TASK_DONE,
  DATASET_TASK_OPEN,
  DATASET_UNTITLED_BOOK,
  DATASET_WIKI_LABELS,
  datasetExportDate,
  datasetStoryOrderLine,
  datasetStoryTimeLine,
  datasetChapterLine,
} from '../copy/datasetExportCopy';
import type { DatasetPlan } from './datasetExport';
import { DATASET_WIKI_CSS, DATASET_WIKI_SCRIPT } from './datasetWikiAssets';

/**
 * WO-154：把資料集規劃寫成單一離線網頁（.html）。純函式，不碰 .db、不寫事件。
 *
 * 離線與安全：
 * - CSS、腳本全部內嵌，不引用任何外部網址；另加內容安全政策（default-src 'none'），瀏覽器自己也擋外連。
 * - 稿子裡的字有兩條路進檔：一是轉寫後的內文，逐字 HTML 跳脫後才放進 html 欄位；
 *   二是書名、卡名等，在 JSON 裡是純字串，腳本顯示前再跳脫一次。
 * - JSON 內嵌時把 < > & 與行分隔字元改成 \uXXXX，內容不可能提早結束 script 區塊。
 * - 卡片裡的網址一律當純文字，不產生 href；唯一的連結是本檔內的 #/c/<代號>（代號是流水號，不是卡片 id）。
 * - 不輸出 <img>、extraColumns、卡片 id、parent_id、is_collapsed。
 */

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 轉寫後的 HTML 取回純文字（只會有本模組自己產生的標籤）。 */
export function wikiPlainText(html: string): string {
  return html
    .replace(/<(?:br|\/p|\/li|\/h2|\/h3|\/blockquote|\/ul|\/ol)[^>]*>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ---------------- Markdown 轉寫（對齊 WO-153 決-2 的範圍） ---------------- */

interface Piece {
  text: string;
  bold: boolean;
  italics: boolean;
  /** false 表示這段是連結、程式碼、圖片語法或原始 HTML 的原文，不要再套卡名連結。 */
  linkable?: boolean;
}
type Line = Piece[];
interface Style {
  bold: boolean;
  italics: boolean;
}
interface Loose {
  type: string;
  raw: string;
  text?: string;
  tokens?: Token[];
}
const loose = (token: Token): Loose => token as unknown as Loose;

/** 把一段純文字換成 HTML（含自動連結）。 */
type TextToHtml = (text: string) => string;

function collectInline(tokens: readonly Token[], style: Style, lines: Line[]): void {
  const push = (text: string, linkable = true) => {
    text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part !== '') lines[lines.length - 1]!.push({ text: part, bold: style.bold, italics: style.italics, linkable });
    });
  };
  for (const token of tokens) {
    const t = loose(token);
    switch (t.type) {
      case 'strong':
        collectInline(t.tokens ?? [], { ...style, bold: true }, lines);
        break;
      case 'em':
        collectInline(t.tokens ?? [], { ...style, italics: true }, lines);
        break;
      case 'br':
        lines.push([]);
        break;
      case 'checkbox':
        break;
      case 'text':
        if (t.tokens && t.tokens.length > 0) collectInline(t.tokens, style, lines);
        else push(t.raw);
        break;
      case 'escape':
        push(t.raw.startsWith('\\') ? t.raw.slice(1) : (t.text ?? t.raw));
        break;
      case 'image':
        // 圖片語法當純文字留下原文，不輸出 <img>。
        push(t.raw !== '' ? t.raw : (t.text ?? ''), false);
        break;
      default:
        // 連結（含網址）、行內程式碼、刪除線、原始 HTML：當純文字，保留原始標記，且不再套卡名連結。
        push(t.raw, false);
        break;
    }
  }
}

function inlineLines(tokens: readonly Token[] | undefined, fallbackRaw: string): Line[] {
  const lines: Line[] = [[]];
  const style = { bold: false, italics: false };
  if (tokens && tokens.length > 0) collectInline(tokens, style, lines);
  else collectInline([{ type: 'text', raw: fallbackRaw, text: fallbackRaw } as Token], style, lines);
  while (lines.length > 1 && lines[lines.length - 1]!.length === 0) lines.pop();
  return lines;
}

function rawLines(raw: string): Line[] {
  return raw
    .replace(/\n+$/, '')
    .split('\n')
    .map((text) => (text === '' ? [] : [{ text, bold: false, italics: false }]));
}

/** marked 會吃掉段落換行後的行首空白；以原文逐行補回（行數對得上時）。 */
function restoreLeadingSpace(lines: Line[], raw: string): Line[] {
  const rawParts = raw.replace(/\n+$/, '').split('\n');
  if (rawParts.length !== lines.length) return lines;
  return lines.map((line, index) => {
    const lead = /^[ \t　]+/.exec(rawParts[index]!)?.[0] ?? '';
    if (lead === '' || line.length === 0) return line;
    const [head, ...rest] = line;
    const stripped = head!.text.replace(/^[ \t　]+/, '');
    return [{ text: lead, bold: false, italics: false }, ...(stripped === '' ? [] : [{ ...head!, text: stripped }]), ...rest];
  });
}

function linesHtml(lines: readonly Line[], toHtml: TextToHtml): string {
  return lines
    .map((line) =>
      line
        .map((piece) => {
          let html = piece.linkable === false ? escapeHtml(piece.text) : toHtml(piece.text);
          if (piece.italics) html = `<em>${html}</em>`;
          if (piece.bold) html = `<strong>${html}</strong>`;
          return html;
        })
        .join(''),
    )
    .join('<br>');
}

function listHtml(list: Tokens.List, toHtml: TextToHtml): string {
  const tag = list.ordered ? 'ol' : 'ul';
  const start = list.ordered && typeof list.start === 'number' && Number.isInteger(list.start) ? list.start : 1;
  const startAttr = list.ordered && start !== 1 ? ` start="${start}"` : '';
  const items = list.items.map((item) => {
    const parts: string[] = [];
    let first = true;
    for (const child of item.tokens ?? []) {
      const c = loose(child);
      if (c.type === 'checkbox') continue;
      if (c.type === 'space') {
        const breaks = (c.raw.match(/\n/g) ?? []).length;
        for (let i = 1; i < breaks; i += 1) parts.push('');
        continue;
      }
      if (c.type === 'list') {
        parts.push(listHtml(child as Tokens.List, toHtml));
        continue;
      }
      const lines =
        c.type === 'text' || c.type === 'paragraph' ? inlineLines(c.tokens, c.raw) : rawLines(c.raw);
      let html = linesHtml(lines, c.type === 'text' || c.type === 'paragraph' ? toHtml : escapeHtml);
      if (item.task && first) html = `${escapeHtml(item.checked ? DATASET_TASK_DONE : DATASET_TASK_OPEN)} ${html}`;
      parts.push(html);
      first = false;
    }
    return `<li>${parts.join('<br>')}</li>`;
  });
  return `<${tag}${startAttr}>${items.join('')}</${tag}>`;
}

function blockHtml(token: Token, toHtml: TextToHtml): string {
  const t = loose(token);
  switch (t.type) {
    case 'paragraph':
    case 'text':
      return `<p>${linesHtml(restoreLeadingSpace(inlineLines(t.tokens, t.raw), t.raw), toHtml)}</p>`;
    case 'heading': {
      const depth = (token as Tokens.Heading).depth;
      const tag = depth <= 1 ? 'h2' : 'h3';
      return `<${tag}>${linesHtml(inlineLines(t.tokens, t.raw), toHtml)}</${tag}>`;
    }
    case 'list':
      return listHtml(token as Tokens.List, toHtml);
    case 'blockquote':
      return `<blockquote>${(t.tokens ?? [])
        .filter((child) => loose(child).type !== 'space')
        .map((child) => blockHtml(child, toHtml))
        .join('')}</blockquote>`;
    default:
      // 表格、程式碼區塊、原始 HTML、分隔線與其他語法：當純文字，不做自動連結。
      return `<p>${linesHtml(rawLines(t.raw), escapeHtml)}</p>`;
  }
}

const countNewlines = (text: string) => (text.match(/\n/g) ?? []).length;
const trailingNewlines = (text: string) => /\n*$/.exec(text)![0].length;
const GAP = '<p class="gap"></p>';

/**
 * 卡片內容轉成 HTML。內容是空字串時回空字串。
 * 空行：區塊之間的一個空行由段落間距表示，多出來的空行與內容開頭的空行各補一個 gap 段落。
 */
export function wikiContentHtml(content: string, toHtml: TextToHtml = escapeHtml): string {
  if (content === '') return '';
  const source = content.replace(/\r\n?/g, '\n').replace(/^[ \t　]+$/gm, '');
  const out: string[] = [];
  const gaps = (count: number) => {
    for (let i = 0; i < count; i += 1) out.push(GAP);
  };
  let pending = 0;
  let emitted = false;
  for (const token of parseCardMarkdown(source)) {
    const t = loose(token);
    if (t.type === 'space') {
      pending += countNewlines(t.raw);
      continue;
    }
    gaps(emitted ? Math.max(0, pending - 2) : pending);
    out.push(blockHtml(token, toHtml));
    emitted = true;
    pending = trailingNewlines(t.raw);
  }
  return out.join('');
}

/* ---------------- 自動連結 ---------------- */

/** 依較長卡名優先找出命中位置。自己的卡名也佔位，但不做成連結，避免被較短卡名切開。 */
function collectTitleSpans(
  text: string,
  titles: readonly string[],
  target: ReadonlyMap<string, string>,
  self: string,
): Array<{ start: number; end: number; id: string }> {
  const used = new Uint8Array(text.length);
  const spans: Array<{ start: number; end: number; id: string }> = [];
  for (const title of titles) {
    const id = target.get(title)!;
    if (title.length > text.length) continue;
    let from = 0;
    for (;;) {
      const at = text.indexOf(title, from);
      if (at < 0) break;
      const end = at + title.length;
      let free = true;
      for (let i = at; i < end; i += 1) {
        if (used[i]) {
          free = false;
          break;
        }
      }
      if (free) {
        used.fill(1, at, end);
        if (id !== self) spans.push({ start: at, end, id });
        from = end;
      } else {
        from = at + 1;
      }
    }
  }
  return spans;
}

/**
 * 把純文字裡出現的「其他卡」完整卡名換成連結（HTML）。
 * 較長的卡名優先；已被選走的字不再被短名重複選。self 自己的卡名不連，但仍佔位。
 */
function linkTitles(
  text: string,
  titles: readonly string[],
  target: ReadonlyMap<string, string>,
  self: string,
): string {
  if (text === '') return '';
  const spans = collectTitleSpans(text, titles, target, self);
  if (spans.length === 0) return escapeHtml(text);
  spans.sort((a, b) => a.start - b.start);
  let html = '';
  let cursor = 0;
  for (const span of spans) {
    html += escapeHtml(text.slice(cursor, span.start));
    html += `<a class="wiki-link" href="#/c/${span.id}">${escapeHtml(text.slice(span.start, span.end))}</a>`;
    cursor = span.end;
  }
  return html + escapeHtml(text.slice(cursor));
}

/* ---------------- 內嵌資料 ---------------- */

export interface WikiChip {
  /** CSS 類別：time、''、ch、none、back。 */
  k: string;
  t: string;
}

export interface WikiCard {
  id: string;
  cat: number;
  parent: string | null;
  level: number;
  title: string;
  /** 非預設色的 #rrggbb（小寫）；預設色是空字串。 */
  color: string;
  time: string;
  chapter: string;
  ord: string;
  chips: WikiChip[];
  /** 已跳脫、已轉寫的內文 HTML。 */
  html: string;
  /** 內文純文字（搜尋與摘要用）。 */
  text: string;
  /** 相關卡片代號。 */
  rel: string[];
}

export interface WikiData {
  bookTitle: string;
  exportDate: string;
  lead: string;
  labels: typeof DATASET_WIKI_LABELS;
  categories: Array<{ name: string; ids: string[] }>;
  cards: WikiCard[];
  timeline: Array<{ id: string; back: boolean; none: boolean }>;
}

const LEAD_MAX = 200;

export function buildWikiData(plan: DatasetPlan, now: Date): WikiData {
  const flat = plan.sections.flatMap((section, cat) => section.cards.map((entry) => ({ entry, cat })));
  const wid = new Map<string, string>(flat.map(({ entry }, index) => [entry.id, `c${index}`]));
  const target = new Map<string, string>();
  for (const { entry } of flat) {
    if (entry.titled && !target.has(entry.title)) target.set(entry.title, wid.get(entry.id)!);
  }
  const titles = [...target.keys()].sort((a, b) => b.length - a.length);
  const timelineById = new Map(plan.timeline.map((event) => [event.id, event]));

  // 誰提到誰：只看完整卡名是否出現在原文裡。
  const mentions = new Map<string, Set<string>>();
  for (const { entry } of flat) {
    const self = wid.get(entry.id)!;
    const found = new Set<string>();
    for (const span of collectTitleSpans(entry.content, titles, target, self)) {
      found.add(span.id);
    }
    mentions.set(self, found);
  }

  const cards: WikiCard[] = flat.map(({ entry, cat }) => {
    const id = wid.get(entry.id)!;
    const parent = entry.parentId === null ? null : (wid.get(entry.parentId) ?? null);
    const html = wikiContentHtml(entry.content, (text) => linkTitles(text, titles, target, id));
    const chips: WikiChip[] = [];
    const event = timelineById.get(entry.id);
    if (entry.storyTime !== '') chips.push({ k: 'time', t: datasetStoryTimeLine(entry.storyTime) });
    if (entry.storyOrder !== null) chips.push({ k: '', t: datasetStoryOrderLine(entry.storyOrder) });
    if (entry.chapterTitle !== '') chips.push({ k: 'ch', t: datasetChapterLine(entry.chapterTitle) });
    else if (event?.unassigned) chips.push({ k: 'none', t: DATASET_WIKI_LABELS.unassigned });
    if (event?.flashback) chips.push({ k: 'back', t: DATASET_WIKI_LABELS.flashback });
    return {
      id,
      cat,
      parent,
      level: entry.level,
      title: entry.title,
      color: entry.color,
      time: entry.storyTime,
      chapter: entry.chapterTitle,
      ord: entry.storyOrder === null ? '' : datasetStoryOrderLine(entry.storyOrder),
      chips,
      html,
      text: wikiPlainText(html),
      rel: [],
    };
  });

  const byId = new Map(cards.map((card) => [card.id, card]));
  for (const card of cards) {
    const related = new Set<string>(mentions.get(card.id) ?? []);
    for (const [other, found] of mentions) if (found.has(card.id)) related.add(other);
    card.rel = cards
      .filter((other) => related.has(other.id) && other.parent !== card.id && card.parent !== other.id)
      .map((other) => other.id);
  }

  const leadCard = cards.find((card) => card.html !== '' && card.text !== '');
  let lead = '';
  if (leadCard) {
    const firstPara = /<p>(.*?)<\/p>/s.exec(leadCard.html);
    lead = wikiPlainText(firstPara ? firstPara[1]! : leadCard.html);
    const chars = Array.from(lead);
    if (chars.length > LEAD_MAX) lead = `${chars.slice(0, LEAD_MAX).join('')}……`;
  }

  return {
    bookTitle: plan.bookTitle.replace(/\r\n|\r|\n/g, ' ').trim() || DATASET_UNTITLED_BOOK,
    exportDate: datasetExportDate(now),
    lead,
    labels: DATASET_WIKI_LABELS,
    categories: plan.sections.map((section, cat) => ({
      name: section.categoryName,
      ids: cards.filter((card) => card.cat === cat).map((card) => card.id),
    })),
    cards,
    timeline: plan.timeline
      .filter((event) => byId.has(wid.get(event.id) ?? ''))
      .map((event) => ({ id: wid.get(event.id)!, back: event.flashback, none: event.unassigned })),
  };
}

/** JSON 放進 script 區塊用：不讓內容出現 < > & 與行分隔字元。 */
export function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/** 組出整個網頁。 */
export function datasetWikiHtml(plan: DatasetPlan, now: Date = new Date()): string {
  const data = buildWikiData(plan, now);
  const title = escapeHtml(data.bookTitle);
  const L = DATASET_WIKI_LABELS;
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-Hant">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${title}　${escapeHtml(L.root)}</title>`,
    `<style>${DATASET_WIKI_CSS}</style>`,
    '</head>',
    '<body>',
    '<div class="app">',
    '<header class="topbar">',
    `<button type="button" class="menu-btn" id="menuBtn" aria-controls="sidebar" aria-expanded="false">${escapeHtml(L.menu)}</button>`,
    `<div class="brand"><p class="brand-title">${title}</p><p class="brand-meta">${escapeHtml(L.root)}　·　${escapeHtml(data.exportDate)}</p></div>`,
    '<form class="search-wrap" id="searchForm" action="#/search" role="search">',
    '<svg class="search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 11l3 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    `<input id="searchInput" type="search" name="q" placeholder="${escapeHtml(L.searchPlaceholder)}" autocomplete="off" aria-label="${escapeHtml(L.searchPlaceholder)}">`,
    '</form>',
    '</header>',
    '<div class="backdrop" id="backdrop" hidden></div>',
    `<nav class="sidebar" id="sidebar" aria-label="${escapeHtml(L.navLabel)}"></nav>`,
    '<main class="main" id="main"></main>',
    '</div>',
    `<script type="application/json" id="wiki-data">${safeJson(data)}</script>`,
    `<script>${DATASET_WIKI_SCRIPT}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
