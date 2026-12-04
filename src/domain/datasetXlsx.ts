import { strToU8, zipSync } from 'fflate';
import type { Token, Tokens } from 'marked';
import { parseCardMarkdown } from '../components/cardMarkdown';
import {
  DATASET_TASK_DONE,
  DATASET_TASK_OPEN,
  DATASET_UNTITLED_BOOK,
  DATASET_XLSX_COLUMNS,
  DATASET_XLSX_FALLBACK_SHEET,
  DATASET_XLSX_TOO_LONG,
} from '../copy/datasetExportCopy';
import { CATEGORY_TIMELINE } from './cardCategories';
import { contrastRatio, parseHexColor, sRgbLuminance } from './cards';
import type { DatasetCardEntry, DatasetPlan, DatasetSection } from './datasetExport';
import { MARKUP_HINT } from './datasetMarkup';

/**
 * WO-155：把資料集規劃寫成 Excel（.xlsx）。
 * 自己組 SpreadsheetML，再用 fflate 的 zipSync 打包；不引入試算表套件，不連網。
 *
 * - 一個分類一張工作表，每張卡一列；第一列是粗體欄名並凍結。
 * - 所有文字都放 sharedStrings（不寫公式、不寫超連結），「=」「+」開頭的字也只是字串。
 * - 顏色欄：非預設色寫色碼並塗該格（字色選對比較高的黑或白）；其他欄不塗色。
 */

/** Excel 單格上限。 */
export const XLSX_CELL_LIMIT = 32767;
const SHEET_NAME_LIMIT = 31;

/* ---------------- 文字清理 ---------------- */

/** 拿掉 XML 1.0 不允許的控制字元與孤立的代理字元；換行一律變 \n。 */
export function xlsxCleanText(text: string): string {
  const source = text.replace(/\r\n?/g, '\n');
  let out = '';
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = source.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += source[i]! + source[i + 1]!;
        i += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (code < 0x20 && code !== 0x09 && code !== 0x0a) continue;
    if (code === 0xfffe || code === 0xffff) continue;
    out += source[i]!;
  }
  return out;
}

const xmlEscape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** 取前 limit 個 UTF-16 字元，不切斷代理對。 */
function takeUnits(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let end = limit;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/** 單格文字：清理後超過上限就截斷並加說明。 */
export function xlsxCellText(text: string): string {
  const clean = xlsxCleanText(text);
  if (clean.length <= XLSX_CELL_LIMIT) return clean;
  return takeUnits(clean, XLSX_CELL_LIMIT - DATASET_XLSX_TOO_LONG.length) + DATASET_XLSX_TOO_LONG;
}

/* ---------------- 工作表名稱 ---------------- */

function cleanSheetName(name: string): string {
  const strip = (value: string) => value.trim().replace(/^'+|'+$/g, '').trim();
  const cleaned = strip(xlsxCleanText(name).replace(/[[\]:*?/\\]/g, '').replace(/\n/g, ' '));
  return strip(takeUnits(cleaned, SHEET_NAME_LIMIT));
}

/** 依順序把分類名稱變成合法、不重複（不分大小寫）的工作表名稱。 */
export function xlsxSheetNames(names: readonly string[]): string[] {
  // History 是 Excel 的保留名稱：先當成已被占用，第一個叫 History 的就會改成 History（2）。
  const used = new Set<string>(['history']);
  return names.map((raw) => {
    const base = cleanSheetName(raw) || DATASET_XLSX_FALLBACK_SHEET;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) {
      const suffix = `（${n}）`;
      name = takeUnits(base, SHEET_NAME_LIMIT - suffix.length).replace(/'+$/, '') + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/* ---------------- 內容轉純文字（規則與 Word 一致，只是拿掉樣式） ---------------- */

interface Loose {
  type: string;
  raw: string;
  text?: string;
  tokens?: Token[];
}
const loose = (token: Token): Loose => token as unknown as Loose;

const countNewlines = (text: string) => (text.match(/\n/g) ?? []).length;
const trailingNewlines = (text: string) => /\n*$/.exec(text)![0].length;

/** 行內語法轉成「一行一行」的純文字。換行（br）與文字裡的 LF 都換行。 */
function collectInline(tokens: readonly Token[], lines: string[]): void {
  const push = (text: string) => {
    text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push('');
      lines[lines.length - 1] += part;
    });
  };
  for (const token of tokens) {
    const t = loose(token);
    switch (t.type) {
      case 'br':
        lines.push('');
        break;
      case 'checkbox':
        // 工作項目的核取方塊由清單那一層用前綴表示，這裡不輸出。
        break;
      case 'strong':
      case 'em':
      case 'del':
      case 'link':
        if (t.tokens && t.tokens.length > 0) collectInline(t.tokens, lines);
        else push(t.text ?? '');
        break;
      case 'text':
        if (t.tokens && t.tokens.length > 0) collectInline(t.tokens, lines);
        else push(t.raw);
        break;
      case 'escape':
        // 作者打的 \* 只留 *；用 raw 取字，不依賴 marked 是否已做過 HTML 跳脫。
        push(t.raw.startsWith('\\') ? t.raw.slice(1) : (t.text ?? t.raw));
        break;
      case 'codespan':
        push(/^(`+)([\s\S]*?)\1$/.exec(t.raw)?.[2] ?? t.raw);
        break;
      case 'image':
        // 圖片語法當純文字原樣留下（工單 2.3），不嵌圖、不只留替代文字。
        push(t.raw);
        break;
      default:
        // 原始 HTML 與其他少見語法：當純文字，保留原文。
        push(t.raw);
        break;
    }
  }
}

function inlineLines(tokens: readonly Token[] | undefined, fallbackRaw: string): string[] {
  const lines = [''];
  if (tokens && tokens.length > 0) collectInline(tokens, lines);
  else collectInline([{ type: 'text', raw: fallbackRaw, text: fallbackRaw } as Token], lines);
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** 原樣當純文字：一行一行，不含結尾換行。 */
const rawLines = (raw: string): string[] => raw.replace(/\n+$/, '').split('\n');

/** marked 在段落裡換行後會吃掉下一行開頭的空白；作者排的行首空白要原樣保留（做法同 Word）。 */
function restoreLeadingSpace(lines: string[], raw: string): string[] {
  const rawParts = raw.replace(/\n+$/, '').split('\n');
  if (rawParts.length !== lines.length) return lines;
  return lines.map((line, index) => {
    const lead = /^[ \t　]+/.exec(rawParts[index]!)?.[0] ?? '';
    if (lead === '' || line === '') return line;
    return lead + line.replace(/^[ \t　]+/, '');
  });
}

function listLines(list: Tokens.List, depth: number): string[] {
  const out: string[] = [];
  const indent = '  '.repeat(depth);
  const start = list.ordered && typeof list.start === 'number' && Number.isInteger(list.start) && list.start >= 0 ? list.start : 1;
  list.items.forEach((item, itemIndex) => {
    let first = true;
    // 項目內區塊之間的空行數 ＝ 之間的換行數 − 1（規則同 tokenLines，也同 Word）。
    let pending = 0;
    let emitted = false;
    for (const child of item.tokens ?? []) {
      const c = loose(child);
      if (c.type === 'checkbox') continue;
      if (c.type === 'space') {
        pending += countNewlines(c.raw);
        continue;
      }
      if (emitted) for (let i = 0; i < Math.max(0, pending - 1); i += 1) out.push('');
      emitted = true;
      pending = trailingNewlines(c.raw);
      if (c.type === 'list') {
        out.push(...listLines(child as Tokens.List, depth + 1));
        continue;
      }
      const lines =
        c.type === 'text' || c.type === 'paragraph' ? inlineLines(c.tokens, c.raw) : rawLines(c.raw);
      const marker = item.task
        ? `${item.checked ? DATASET_TASK_DONE : DATASET_TASK_OPEN} `
        : list.ordered
          ? `${start + itemIndex}. `
          : '• ';
      lines.forEach((line, index) => {
        // 同一項目的續行與項目文字對齊，不再加符號。
        out.push(first && index === 0 ? `${indent}${marker}${line}` : `${indent}  ${line}`);
      });
      first = false;
    }
    // 項目之間的空行：看這個項目原文結尾有幾個換行（最後一項的結尾由外層的區塊間距處理）。
    if (itemIndex < list.items.length - 1) {
      for (let i = 0; i < Math.max(0, trailingNewlines(item.raw) - 1); i += 1) out.push('');
    }
  });
  return out;
}

function blockLines(token: Token): string[] {
  const t = loose(token);
  switch (t.type) {
    case 'paragraph':
    case 'text':
      return restoreLeadingSpace(inlineLines(t.tokens, t.raw), t.raw);
    case 'heading':
      return inlineLines(t.tokens, t.raw);
    case 'list':
      return listLines(token as Tokens.List, 0);
    case 'blockquote':
      // 引用區塊只留文字，不留「>」。
      return tokenLines(t.tokens ?? []);
    default:
      // 表格、程式碼區塊、原始 HTML、分隔線與其他語法：當純文字原樣留下。
      return rawLines(t.raw);
  }
}

/** 區塊之間的空行數 ＝ 之間的換行數 − 1；內容開頭與結尾的換行各自就是空行（規則同 Word 的 contentParagraphs）。 */
function tokenLines(tokens: readonly Token[]): string[] {
  const out: string[] = [];
  const blank = (count: number) => {
    for (let i = 0; i < count; i += 1) out.push('');
  };
  let pending = 0;
  let emitted = false;
  for (const token of tokens) {
    const t = loose(token);
    if (t.type === 'space') {
      pending += countNewlines(t.raw);
      continue;
    }
    blank(emitted ? Math.max(0, pending - 1) : pending);
    out.push(...blockLines(token));
    emitted = true;
    pending = trailingNewlines(t.raw);
  }
  blank(pending);
  return out;
}

/** 卡片內容轉成純文字。沒有任何標記時與原文逐字相同（只把 \r\n 正規化成 \n）。 */
export function xlsxPlainText(content: string): string {
  if (content === '') return '';
  const source = content.replace(/\r\n?/g, '\n');
  if (!MARKUP_HINT.test(source)) return source;
  // 只含空白字元的行當成空行（原因同 Word：避免空行數算錯）。
  const parsed = source.replace(/^[ \t　]+$/gm, '');
  return tokenLines(parseCardMarkdown(parsed)).join('\n');
}

/* ---------------- 列資料 ---------------- */

export interface XlsxCell {
  /** 字串（放 sharedStrings）或數值。 */
  value: string | number;
  /** 顏色欄：要塗的色碼（#rrggbb 小寫）。 */
  fill?: string;
  /** 內容欄：自動換行。 */
  wrap?: boolean;
}

export interface XlsxSheetData {
  name: string;
  /** 欄名，同時決定欄位順序。 */
  header: string[];
  /** 每欄寬度（字元數）。 */
  widths: number[];
  /** 每列的儲存格；空格是 null。 */
  rows: Array<Array<XlsxCell | null>>;
}

const text = (value: string, wrap = false): XlsxCell | null => (value === '' ? null : { value, wrap });

/** 一個分類的欄名與列資料（不含工作表名稱）。 */
export function xlsxRows(section: DatasetSection): Pick<XlsxSheetData, 'header' | 'widths' | 'rows'> {
  const C = DATASET_XLSX_COLUMNS;
  const timeline = section.categoryId === CATEGORY_TIMELINE;
  const titleById = new Map(section.cards.map((card) => [card.id, card.title]));
  const header: string[] = [C.level, C.parent, C.title, C.content];
  const widths = [6, 18, 22, 60];
  if (timeline) {
    header.push(C.storyTime, C.storyOrder, C.chapter);
    widths.push(14, 10, 20);
  }
  header.push(C.color);
  widths.push(10);
  const rows = section.cards.map((card: DatasetCardEntry) => {
    const row: Array<XlsxCell | null> = [
      { value: card.level + 1 },
      text(card.parentId === null ? '' : (titleById.get(card.parentId) ?? '')),
      text(card.title),
      text(xlsxPlainText(card.content), true),
    ];
    if (timeline) {
      row.push(text(card.storyTime), card.storyOrder === null ? null : { value: card.storyOrder }, text(card.chapterTitle));
    }
    row.push(card.color === '' ? null : { value: card.color, fill: card.color });
    return row;
  });
  return { header, widths, rows };
}

/* ---------------- SpreadsheetML ---------------- */

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** 欄號轉字母：0 → A。 */
function columnLetter(index: number): string {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** 固定的樣式編號；顏色格的樣式接在後面。 */
const STYLE_BODY = 0;
const STYLE_HEADER = 1;
const STYLE_WRAP = 2;
const STYLE_FIXED = 3;

class Styles {
  private readonly fills: string[] = [];
  private readonly xfs: Array<{ fill: string; dark: boolean }> = [];
  private readonly index = new Map<string, number>();

  /** 顏色格的樣式編號。 */
  colorStyle(hex: string): number {
    const found = this.index.get(hex);
    if (found !== undefined) return found;
    const rgb = parseHexColor(hex) ?? [255, 255, 255];
    const lum = sRgbLuminance(rgb[0], rgb[1], rgb[2]);
    const dark = contrastRatio(lum, 0) >= contrastRatio(lum, 1);
    this.fills.push(hex.slice(1).toUpperCase());
    this.xfs.push({ fill: hex, dark });
    const id = STYLE_FIXED + this.xfs.length - 1;
    this.index.set(hex, id);
    return id;
  }

  xml(): string {
    // 字型：0 一般、1 粗體、2 黑字、3 白字。填色：0 無、1 gray125（規格要求的兩個預設）、之後是顏色格。
    const fills = [
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      ...this.fills.map((rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`),
    ];
    const top = '<alignment vertical="top"/>';
    const xfs = [
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">${top}</xf>`,
      `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">${top}</xf>`,
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
      ...this.xfs.map(
        (xf, i) =>
          `<xf numFmtId="0" fontId="${xf.dark ? 2 : 3}" fillId="${i + 2}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">${top}</xf>`,
      ),
    ];
    return (
      `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}">` +
      '<fonts count="4">' +
      '<font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
      '<font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/></font>' +
      '<font><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
      '</fonts>' +
      `<fills count="${fills.length}">${fills.join('')}</fills>` +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>'
    );
  }
}

class SharedStrings {
  private readonly list: string[] = [];
  private readonly index = new Map<string, number>();
  add(value: string): number {
    const clean = xlsxCellText(value);
    const found = this.index.get(clean);
    if (found !== undefined) return found;
    this.list.push(clean);
    this.index.set(clean, this.list.length - 1);
    return this.list.length - 1;
  }
  xml(refCount: number): string {
    const items = this.list.map((value) => `<si><t xml:space="preserve">${xmlEscape(value)}</t></si>`).join('');
    return `${XML_HEAD}<sst xmlns="${NS_MAIN}" count="${refCount}" uniqueCount="${this.list.length}">${items}</sst>`;
  }
}

function sheetXml(sheet: XlsxSheetData, first: boolean, styles: Styles, strings: SharedStrings, refs: { count: number }): string {
  const cell = (col: number, row: number, value: string | number, style: number): string => {
    const ref = `${columnLetter(col)}${row}`;
    if (typeof value === 'number') return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
    refs.count += 1;
    return `<c r="${ref}" s="${style}" t="s"><v>${strings.add(value)}</v></c>`;
  };
  const headerRow = `<row r="1">${sheet.header.map((name, col) => cell(col, 1, name, STYLE_HEADER)).join('')}</row>`;
  const body = sheet.rows
    .map((row, index) => {
      const r = index + 2;
      const cells = row
        .map((item, col) => {
          if (item === null) return '';
          const style = item.fill !== undefined ? styles.colorStyle(item.fill) : item.wrap === true ? STYLE_WRAP : STYLE_BODY;
          return cell(col, r, item.value, style);
        })
        .join('');
      return `<row r="${r}">${cells}</row>`;
    })
    .join('');
  const cols = sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  return (
    `${XML_HEAD}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<sheetViews><sheetView${first ? ' tabSelected="1"' : ''} workbookViewId="0">` +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
    '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<cols>${cols}</cols><sheetData>${headerRow}${body}</sheetData></worksheet>`
  );
}

/** 資料集規劃 → .xlsx 位元組。 */
export function datasetXlsxBytes(plan: DatasetPlan, now: Date = new Date()): Uint8Array {
  const names = xlsxSheetNames(plan.sections.map((section) => section.categoryName));
  const sheets: XlsxSheetData[] = plan.sections.map((section, i) => ({ name: names[i]!, ...xlsxRows(section) }));
  const styles = new Styles();
  const strings = new SharedStrings();
  const refs = { count: 0 };
  const sheetFiles: Record<string, Uint8Array> = {};
  sheets.forEach((sheet, i) => {
    sheetFiles[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheet, i === 0, styles, strings, refs));
  });

  const bookTitle = xlsxCleanText(plan.bookTitle).replace(/\n/g, ' ').trim() || DATASET_UNTITLED_BOOK;
  const contentTypes =
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '</Types>';
  const rootRels =
    `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">` +
    `<Relationship Id="rId1" Type="${REL_BASE}/officeDocument" Target="xl/workbook.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '</Relationships>';
  const workbook =
    `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><bookViews><workbookView/></bookViews><sheets>` +
    sheets.map((sheet, i) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
    '</sheets></workbook>';
  const workbookRels =
    `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">` +
    sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_BASE}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="${REL_BASE}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${sheets.length + 2}" Type="${REL_BASE}/sharedStrings" Target="sharedStrings.xml"/>` +
    '</Relationships>';
  // 只寫書名與建立時間；不寫作者帳號或裝置資訊。
  const core =
    `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${xmlEscape(bookTitle)}</dc:title>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now.toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created>` +
    '</cp:coreProperties>';

  return zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypes),
      '_rels/.rels': strToU8(rootRels),
      'docProps/core.xml': strToU8(core),
      'xl/workbook.xml': strToU8(workbook),
      'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
      'xl/styles.xml': strToU8(styles.xml()),
      'xl/sharedStrings.xml': strToU8(strings.xml(refs.count)),
      ...sheetFiles,
    },
    { mtime: now },
  );
}
