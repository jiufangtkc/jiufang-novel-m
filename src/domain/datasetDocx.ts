import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  LevelFormat,
  Packer,
  PageOrientation,
  Paragraph,
  TextRun,
  UnderlineType,
  type ParagraphChild,
} from 'docx';
import type { Token, Tokens } from 'marked';
import { isSafeUrl, parseCardMarkdown } from '../components/cardMarkdown';
import {
  DATASET_DOC_SUBTITLE,
  DATASET_TASK_DONE,
  DATASET_TASK_OPEN,
  DATASET_UNTITLED_BOOK,
  datasetExportDate,
} from '../copy/datasetExportCopy';
import type { DatasetPlan } from './datasetExport';
import { A4_HEIGHT_TWIP, A4_WIDTH_TWIP, DOCX_HALF_POINTS, MARGIN_TWIP, PARAGRAPH_SPACING, RUN_PROPS, xmlSafeText } from './docxExport';

/**
 * WO-153：把資料集規劃寫成 Word（.docx）。版面常數與 xmlSafeText 沿用 docxExport.ts，不另抄一份。
 *
 * 版面（九方 2026-12-04 核准的白話工單）：
 * - 開頭：書名、「資料集」、匯出日期（裝置本地日）、一個空段落；不做書名頁、目錄、頁碼。
 * - 分類大標題：加粗、16 點；第一個輸出的分類接在開頭下面，之後每個分類另起一頁。
 * - 卡名加粗 12 點；子卡每層往右縮 425 twip；補充行與正文 12 點、不加粗，與卡名同一層縮排。
 * - 卡與卡之間一個空段落。顏色、id、母卡代號、收合狀態都不輸出（決-3）。
 * - 卡片內容的常用標記（粗體、斜體、清單、小標題、段落與換行）轉成 Word 樣式；其餘當純文字（決-2）。
 */

export const DATASET_HEADING_HALF_POINTS = 32;
/** 子卡每一層往右縮的寬度（約 0.75 公分）。 */
export const DATASET_LEVEL_INDENT_TWIP = 425;
/** 清單每一層往右縮的寬度。 */
export const DATASET_LIST_STEP_TWIP = 420;
const LIST_MAX_LEVEL = 3;
const BULLET_REF = 'dataset-bullet';
const ORDERED_REF = 'dataset-ordered';
const orderedReference = (start: number) => `${ORDERED_REF}-${start}`;

/** 一小段同樣式的文字。 */
interface Piece {
  text: string;
  bold: boolean;
  italics: boolean;
  link?: string;
}
type Line = Piece[];

interface Style {
  bold: boolean;
  italics: boolean;
  link?: string;
}

interface Loose {
  type: string;
  raw: string;
  text?: string;
  tokens?: Token[];
}
const loose = (token: Token): Loose => token as unknown as Loose;

/** 整份文件共用：有序清單每一份各用自己的編號，才不會接著上一份往下數。 */
export interface BuildContext {
  nextInstance: number;
  /** 本文件用到的有序清單起始編號（每種起始值各一份編號設定）。 */
  orderedStarts: Set<number>;
}

/* ---------------- 段落 ---------------- */

interface ParagraphOptions {
  indentLeft: number;
  hanging?: number;
  numbering?: { reference: string; level: number; instance?: number };
  bold?: boolean;
  halfPoints?: number;
  pageBreakBefore?: boolean;
}

function runOf(piece: Piece, options: ParagraphOptions): TextRun {
  return new TextRun({
    text: xmlSafeText(piece.text),
    ...RUN_PROPS,
    size: options.halfPoints ?? DOCX_HALF_POINTS,
    bold: piece.bold || options.bold === true ? true : undefined,
    italics: piece.italics ? true : undefined,
    ...(piece.link ? { underline: { type: UnderlineType.SINGLE }, color: '0563C1' } : {}),
  });
}

function paragraphOf(line: Line, options: ParagraphOptions): Paragraph {
  const children: ParagraphChild[] = line
    .filter((piece) => xmlSafeText(piece.text) !== '')
    .map((piece) =>
      piece.link ? new ExternalHyperlink({ link: piece.link, children: [runOf(piece, options)] }) : runOf(piece, options),
    );
  const hasIndent = options.indentLeft > 0 || (options.hanging ?? 0) > 0;
  return new Paragraph({
    pageBreakBefore: options.pageBreakBefore === true ? true : undefined,
    alignment: AlignmentType.LEFT,
    spacing: PARAGRAPH_SPACING,
    // 段落標記也指定字型大小，空段落與清單符號的高度才會是 12 點新細明體。
    run: { ...RUN_PROPS, size: options.halfPoints ?? DOCX_HALF_POINTS },
    ...(hasIndent ? { indent: { left: options.indentLeft, hanging: options.hanging } } : {}),
    ...(options.numbering ? { numbering: { ...options.numbering, custom: true } } : {}),
    children,
  });
}

const plainPiece = (text: string): Piece => ({ text, bold: false, italics: false });
const plainLine = (text: string): Line => (text === '' ? [] : [plainPiece(text)]);

/* ---------------- Markdown：行內 ---------------- */

/** 行內語法轉成「一行一行」的小段文字。換行（br）與文字裡的 LF 都換行。 */
function collectInline(tokens: readonly Token[], style: Style, lines: Line[]): void {
  const push = (text: string, as: Style = style) => {
    text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part !== '') lines[lines.length - 1]!.push({ text: part, bold: as.bold, italics: as.italics, link: as.link });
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
        // 工作項目的核取方塊由清單那一層用前綴表示，這裡不輸出。
        break;
      case 'text':
        if (t.tokens && t.tokens.length > 0) collectInline(t.tokens, style, lines);
        else push(t.raw);
        break;
      case 'escape':
        // 作者打的 \* 只留 *；用 raw 取字，不依賴 marked 是否已做過 HTML 跳脫。
        push(t.raw.startsWith('\\') ? t.raw.slice(1) : (t.text ?? t.raw));
        break;
      case 'link': {
        const href = (token as Tokens.Link).href;
        const safe = isSafeUrl(href) ? href.replace(/[\u0000-\u001F\u007F-\u009F\s]+/g, '') : undefined;
        const inner = { ...style, link: safe ?? style.link };
        if (t.tokens && t.tokens.length > 0) collectInline(t.tokens, inner, lines);
        else push(t.text ?? '', inner);
        break;
      }
      case 'image':
        // 圖片語法只出替代文字，不嵌圖。
        push(t.text ?? '');
        break;
      default:
        // 刪除線、行內程式碼、原始 HTML 與其他少見語法：當純文字，保留原始標記。
        push(t.raw);
        break;
    }
  }
}

function inlineLines(tokens: readonly Token[] | undefined, fallbackRaw: string, style: Style): Line[] {
  const lines: Line[] = [[]];
  if (tokens && tokens.length > 0) collectInline(tokens, style, lines);
  else collectInline([{ type: 'text', raw: fallbackRaw, text: fallbackRaw } as Token], style, lines);
  while (lines.length > 1 && lines[lines.length - 1]!.length === 0) lines.pop();
  return lines;
}

/** 原樣當純文字：一行一行，不含結尾換行。 */
function rawLines(raw: string): Line[] {
  return raw.replace(/\n+$/, '').split('\n').map(plainLine);
}

/* ---------------- Markdown：區塊 ---------------- */

function listParagraphs(list: Tokens.List, depth: number, indentLeft: number, context: BuildContext): Paragraph[] {
  const out: Paragraph[] = [];
  const instance = list.ordered ? context.nextInstance++ : undefined;
  // 有序清單照 marked 的 start 起算（例如 3. 4. 就從 3 開始）；每種起始值各用一份編號設定。
  const start = list.ordered && typeof list.start === 'number' && Number.isInteger(list.start) && list.start >= 0 ? list.start : 1;
  if (list.ordered) context.orderedStarts.add(start);
  const orderedRef = orderedReference(start);
  const left = indentLeft + DATASET_LIST_STEP_TWIP * (depth + 1);
  list.items.forEach((item, itemIndex) => {
    let first = true;
    for (const child of item.tokens ?? []) {
      const c = loose(child);
      // marked 把工作項目的 [x]／[ ] 另放成一個 checkbox token；它改由下面的「☑／☐」前綴表示，不當文字輸出。
      if (c.type === 'space' || c.type === 'checkbox') continue;
      if (c.type === 'list') {
        out.push(...listParagraphs(child as Tokens.List, depth + 1, indentLeft, context));
        continue;
      }
      const lines =
        c.type === 'text' || c.type === 'paragraph'
          ? inlineLines(c.tokens, c.raw, { bold: false, italics: false })
          : rawLines(c.raw);
      if (item.task && first) {
        const mark = `${item.checked ? DATASET_TASK_DONE : DATASET_TASK_OPEN} `;
        lines[0] = [plainPiece(mark), ...lines[0]!];
      }
      lines.forEach((line, index) => {
        const marker = first && index === 0;
        out.push(
          paragraphOf(line, {
            indentLeft: left,
            hanging: marker ? DATASET_LIST_STEP_TWIP : undefined,
            numbering:
              marker && !item.task
                ? { reference: list.ordered ? orderedRef : BULLET_REF, level: Math.min(depth, LIST_MAX_LEVEL), instance }
                : undefined,
          }),
        );
      });
      first = false;
    }
    // 項目之間的空行：看這個項目原文結尾有幾個換行（最後一項的結尾由外層的區塊間距處理）。
    if (itemIndex < list.items.length - 1) {
      for (let i = 0; i < Math.max(0, trailingNewlines(item.raw) - 1); i += 1) {
        out.push(paragraphOf([], { indentLeft: left }));
      }
    }
  });
  return out;
}

/**
 * marked 在段落裡換行後，會吃掉下一行開頭的空白（半形、全形）。作者排的行首空白要原樣保留，
 * 所以以段落原文逐行對照：行數相同時，把每行原文的行首空白補回該行。
 */
function restoreLeadingSpace(lines: Line[], raw: string): Line[] {
  const rawParts = raw.replace(/\n+$/, '').split('\n');
  if (rawParts.length !== lines.length) return lines;
  return lines.map((line, index) => {
    const lead = /^[ \t\u3000]+/.exec(rawParts[index]!)?.[0] ?? '';
    if (lead === '' || line.length === 0) return line;
    const [head, ...rest] = line;
    const stripped = head!.text.replace(/^[ \t\u3000]+/, '');
    return [plainPiece(lead), ...(stripped === '' ? [] : [{ ...head!, text: stripped }]), ...rest];
  });
}

function blockParagraphs(token: Token, indentLeft: number, context: BuildContext): Paragraph[] {
  const t = loose(token);
  const indent = { indentLeft };
  switch (t.type) {
    case 'paragraph':
    case 'text':
      return restoreLeadingSpace(inlineLines(t.tokens, t.raw, { bold: false, italics: false }), t.raw).map((line) =>
        paragraphOf(line, indent),
      );
    case 'heading':
      // 小標題：只加粗，不升成分類大標題那一級，也不分頁。
      return inlineLines(t.tokens, t.raw, { bold: true, italics: false }).map((line) => paragraphOf(line, { ...indent, bold: true }));
    case 'list':
      return listParagraphs(token as Tokens.List, 0, indentLeft, context);
    default:
      // 表格、程式碼區塊、原始 HTML、引用、分隔線與其他語法：當純文字。
      return rawLines(t.raw).map((line) => paragraphOf(line, indent));
  }
}

const countNewlines = (text: string) => (text.match(/\n/g) ?? []).length;
const trailingNewlines = (text: string) => /\n*$/.exec(text)![0].length;

/**
 * 有沒有任何可能被當成標記的字元。沒有的話整張卡逐字按行輸出（不經過解析器）；
 * 有的話才解析。兩條路徑對「沒有標記的內容」的結果一樣：一行一段、空行也是一段。
 */
const MARKUP_HINT = /[*_`~|\\<[\]]|^ {0,3}(?:#{1,6}|>)(?:[ \t]|$)|^[ \t]*(?:[-+]|\d+[.)])(?:[ \t]|$)|^[ \t]*[-=]{2,}[ \t]*$/m;

/** 卡片內容轉成段落。內容是空字串時不產生任何段落。 */
export function contentParagraphs(content: string, indentLeft: number, context: BuildContext): Paragraph[] {
  if (content === '') return [];
  const source = content.replace(/\r\n?/g, '\n');
  if (!MARKUP_HINT.test(source)) {
    return source.split('\n').map((line) => paragraphOf(plainLine(line), { indentLeft }));
  }
  // 只含空白字元（半形空格、Tab、全形空格）的行，對讀的人就是空行，但 marked 只把半形空白行當空行，
  // 全形空格行會變成一個內容為全形空格的段落、Tab 與空格行會讓下面數換行的算法停住。
  // 解析前先把這種行當成空行，後面的換行數才對得上。
  const parsed = source.replace(/^[ \t　]+$/gm, '');
  const out: Paragraph[] = [];
  const blank = (count: number) => {
    for (let i = 0; i < count; i += 1) out.push(paragraphOf([], { indentLeft }));
  };
  // 區塊之間的空行數 ＝ 之間的換行數 − 1；內容開頭與結尾的換行各自就是空行。
  let pending = 0;
  let emitted = false;
  for (const token of parseCardMarkdown(parsed)) {
    const t = loose(token);
    if (t.type === 'space') {
      pending += countNewlines(t.raw);
      continue;
    }
    blank(emitted ? Math.max(0, pending - 1) : pending);
    out.push(...blockParagraphs(token, indentLeft, context));
    emitted = true;
    pending = trailingNewlines(t.raw);
  }
  blank(pending);
  return out;
}

/* ---------------- 整份文件 ---------------- */

function numberingConfig(context: BuildContext) {
  const bulletText = ['•', '◦', '▪', '•'];
  const levels = (format: typeof LevelFormat.BULLET | typeof LevelFormat.DECIMAL, start = 1) =>
    [0, 1, 2, 3].map((level) => ({
      level,
      format,
      start,
      text: format === LevelFormat.BULLET ? bulletText[level]! : `%${level + 1}.`,
      alignment: AlignmentType.LEFT,
      style: {
        paragraph: {
          indent: { left: DATASET_LIST_STEP_TWIP * (level + 1), hanging: DATASET_LIST_STEP_TWIP },
        },
      },
    }));
  return {
    config: [
      { reference: BULLET_REF, levels: levels(LevelFormat.BULLET) },
      ...[...new Set([1, ...context.orderedStarts])].map((start) => ({
        reference: orderedReference(start),
        levels: levels(LevelFormat.DECIMAL, start),
      })),
    ],
  };
}

export function buildDatasetDocument(plan: DatasetPlan, now: Date): Document {
  const context: BuildContext = { nextInstance: 1, orderedStarts: new Set() };
  const children: Paragraph[] = [];
  const bookTitle = plan.bookTitle.replace(/\r\n|\r|\n/g, ' ').trim() || DATASET_UNTITLED_BOOK;
  children.push(paragraphOf(plainLine(bookTitle), { indentLeft: 0, bold: true, halfPoints: DATASET_HEADING_HALF_POINTS }));
  children.push(paragraphOf(plainLine(DATASET_DOC_SUBTITLE), { indentLeft: 0 }));
  children.push(paragraphOf(plainLine(datasetExportDate(now)), { indentLeft: 0 }));
  children.push(paragraphOf([], { indentLeft: 0 }));

  plan.sections.forEach((section, sectionIndex) => {
    children.push(
      paragraphOf(plainLine(section.categoryName), {
        indentLeft: 0,
        bold: true,
        halfPoints: DATASET_HEADING_HALF_POINTS,
        pageBreakBefore: sectionIndex > 0,
      }),
    );
    section.cards.forEach((card, cardIndex) => {
      const indentLeft = DATASET_LEVEL_INDENT_TWIP * card.level;
      if (cardIndex > 0) children.push(paragraphOf([], { indentLeft: 0 }));
      children.push(paragraphOf(plainLine(card.title), { indentLeft, bold: true }));
      for (const line of card.supplements) children.push(paragraphOf(plainLine(line), { indentLeft }));
      children.push(...contentParagraphs(card.content, indentLeft, context));
    });
  });

  return new Document({
    styles: {
      default: {
        document: {
          run: RUN_PROPS,
          paragraph: { spacing: PARAGRAPH_SPACING },
        },
      },
    },
    numbering: numberingConfig(context),
    sections: [
      {
        properties: {
          page: {
            size: { width: A4_WIDTH_TWIP, height: A4_HEIGHT_TWIP, orientation: PageOrientation.PORTRAIT },
            margin: { top: MARGIN_TWIP, right: MARGIN_TWIP, bottom: MARGIN_TWIP, left: MARGIN_TWIP },
          },
        },
        children,
      },
    ],
  });
}

export async function datasetDocxBytes(plan: DatasetPlan, now: Date = new Date()): Promise<Uint8Array> {
  const buffer = await Packer.toArrayBuffer(buildDatasetDocument(plan, now));
  return new Uint8Array(buffer);
}
