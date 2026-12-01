import {
  DAILY_WRITE_BOOK_TITLE,
  DAILY_WRITE_RESEND_SUFFIX,
} from '../copy/dailyWriteCopy';
import { sha256Hex } from '../db/fingerprint';

/**
 * WO-145：接收日日寫傳送的純邏輯（名單、協定核可、章名、空篇、去重、書名編號）。
 * 不碰畫面、不碰資料庫；薄接收頁與主 App 共用，所以也不能 import 大型模組。
 */

export const DAILY_WRITE_PROTOCOL_VERSION = 1;

/** 接收路徑鎖定，不得改名。 */
export const DAILY_WRITE_RECEIVE_PATH = '/from-daily-write';

/** type 字串的箭頭是 U+2192，與規格草案逐字相同。 */
export const DAILY_WRITE_MESSAGE_PREFIX = 'jiufang.daily-write→editor-m/';
export const DAILY_WRITE_READY_TYPE = `${DAILY_WRITE_MESSAGE_PREFIX}ready`;
export const DAILY_WRITE_PAYLOAD_TYPE = `${DAILY_WRITE_MESSAGE_PREFIX}payload`;
export const DAILY_WRITE_ACK_TYPE = `${DAILY_WRITE_MESSAGE_PREFIX}ack`;

/** 章名最多 80 個碼點（與匯入章名判斷同一數量）。 */
export const DAILY_WRITE_CHAPTER_TITLE_MAX = 80;

/* ───────────── 來源名單（精確字串，不用萬用字元） ───────────── */

export const EDITOR_M_PRODUCTION_ORIGIN = 'https://jiufang-novel-m.pages.dev';
export const DAILY_WRITE_PRODUCTION_ORIGIN = 'https://jiufang-daily-write.pages.dev';
export const DAILY_WRITE_PREVIEW_ORIGIN = 'https://send-to-editor-m.jiufang-daily-write.pages.dev';

const EDITOR_M_LOCAL_ORIGINS: readonly string[] = ['http://localhost:4173', 'http://127.0.0.1:4173'];
const DAILY_WRITE_LOCAL_ORIGINS: readonly string[] = ['http://localhost:8765', 'http://127.0.0.1:8765'];

/** 編輯器M 的 Cloudflare Pages 預覽站：https 的 *.jiufang-novel-m.pages.dev，且不是正式站。只用來認出「自己是預覽站」。 */
const EDITOR_M_PREVIEW_ORIGIN = /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*\.jiufang-novel-m\.pages\.dev$/;

/** 依「本頁自己的 origin」選出接受哪些日日寫 origin；不認得的自己一律回空名單。 */
export function allowedSenderOrigins(selfOrigin: string): readonly string[] {
  if (selfOrigin === EDITOR_M_PRODUCTION_ORIGIN) return [DAILY_WRITE_PRODUCTION_ORIGIN];
  if (EDITOR_M_LOCAL_ORIGINS.includes(selfOrigin)) return DAILY_WRITE_LOCAL_ORIGINS;
  if (EDITOR_M_PREVIEW_ORIGIN.test(selfOrigin)) {
    return [DAILY_WRITE_PRODUCTION_ORIGIN, DAILY_WRITE_PREVIEW_ORIGIN];
  }
  return [];
}

/** 全字串相等比對；名單外一律 false（呼叫端要完全忽略、不回覆）。 */
export function isAllowedSender(selfOrigin: string, eventOrigin: string): boolean {
  return allowedSenderOrigins(selfOrigin).includes(eventOrigin);
}

/* ───────────── 協定核可 ───────────── */

export interface DailyWriteWork {
  sourceWorkId: string;
  localDate: string;
  title: string | null;
  body: string;
  charCount?: number;
  isArchived?: boolean;
  updatedAt?: string;
  createdAt?: string;
}

export interface DailyWritePayload {
  transferId: string;
  sentAt: string | null;
  projectTitle: string | null;
  chunkIndex: number;
  chunkTotal: number;
  works: DailyWriteWork[];
}

export type PayloadParse =
  /** 不是我們要處理的訊息（字串、別的 type、不是物件）：完全忽略，不回覆。 */
  | { kind: 'ignore' }
  /** 是 payload 但協定版本不認得。 */
  | { kind: 'unsupported-version'; transferId: string | null; chunkIndex: number | null }
  /** 是 payload 但結構不完整。 */
  | { kind: 'invalid'; transferId: string | null; chunkIndex: number | null }
  | { kind: 'payload'; payload: DailyWritePayload };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** YYYY-MM-DD 且是真的存在的日期。 */
export function isValidLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** 單篇核可：必要欄位不合格就回 null（該篇略過，其餘照收）。 */
export function normalizeWork(raw: unknown): DailyWriteWork | null {
  if (!isPlainObject(raw)) return null;
  const { sourceWorkId, localDate, title, body } = raw;
  if (typeof sourceWorkId !== 'string' || sourceWorkId === '') return null;
  if (!isValidLocalDate(localDate)) return null;
  if (typeof body !== 'string') return null;
  if (title !== undefined && title !== null && typeof title !== 'string') return null;
  const work: DailyWriteWork = {
    sourceWorkId,
    localDate,
    title: typeof title === 'string' ? title : null,
    body,
  };
  if (typeof raw.charCount === 'number') work.charCount = raw.charCount;
  if (typeof raw.isArchived === 'boolean') work.isArchived = raw.isArchived;
  if (typeof raw.updatedAt === 'string') work.updatedAt = raw.updatedAt;
  if (typeof raw.createdAt === 'string') work.createdAt = raw.createdAt;
  return work;
}

/**
 * 只解析「物件」；字串訊息（包含被 JSON.stringify 的）一律 ignore。
 * 單篇壞掉（日期不合格等）只略過該篇，不讓整批消失；整批結構壞掉才回 invalid。
 */
export function parsePayloadMessage(data: unknown): PayloadParse {
  if (!isPlainObject(data)) return { kind: 'ignore' };
  if (data.type !== DAILY_WRITE_PAYLOAD_TYPE) return { kind: 'ignore' };
  const transferId = typeof data.transferId === 'string' && data.transferId !== '' ? data.transferId : null;
  const chunk = isPlainObject(data.chunk) ? data.chunk : null;
  const chunkIndex = chunk && isNonNegativeInt(chunk.index) ? chunk.index : null;
  if (data.protocolVersion !== DAILY_WRITE_PROTOCOL_VERSION) {
    return { kind: 'unsupported-version', transferId, chunkIndex };
  }
  const chunkTotal = chunk && isNonNegativeInt(chunk.total) && chunk.total >= 1 ? chunk.total : null;
  if (
    transferId === null ||
    chunkIndex === null ||
    chunkTotal === null ||
    chunkIndex >= chunkTotal ||
    !Array.isArray(data.works)
  ) {
    return { kind: 'invalid', transferId, chunkIndex };
  }
  const works: DailyWriteWork[] = [];
  for (const raw of data.works) {
    const work = normalizeWork(raw);
    if (work) works.push(work);
  }
  return {
    kind: 'payload',
    payload: {
      transferId,
      sentAt: typeof data.sentAt === 'string' ? data.sentAt : null,
      projectTitle: typeof data.projectTitle === 'string' ? data.projectTitle : null,
      chunkIndex,
      chunkTotal,
      works,
    },
  };
}

/* ───────────── 內容雜湊、空篇、章名 ───────────── */

/** 換行統一成 LF。 */
export function normalizeLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** 正文去掉首尾空白（含全形空白與換行）後為空。只有英文或數字的正文不是空篇。 */
export function isBlankBody(body: string): boolean {
  return body.trim() === '';
}

/**
 * 內容雜湊：`標題（無則空字串）+ LF + 正文（換行統一 LF）` 的 UTF-8 SHA-256 小寫十六進位。
 * 不含 localDate、sourceWorkId、charCount；不刪首尾空白。
 */
export function dailyWriteContentHash(work: Pick<DailyWriteWork, 'title' | 'body'>): string {
  const text = `${work.title ?? ''}\n${normalizeLineBreaks(work.body)}`;
  return sha256Hex(new TextEncoder().encode(text)).toLowerCase();
}

function truncateCodePoints(text: string, max: number): string {
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(0, max).join('');
}

/** 章名：有標題「日期　標題」（U+3000），無標題或標題只含空白只放日期。超長依碼點截斷，不丟篇。 */
export function dailyWriteChapterTitle(work: Pick<DailyWriteWork, 'localDate' | 'title'>): {
  title: string;
  truncated: boolean;
} {
  const title = (work.title ?? '').trim();
  const full = title === '' ? work.localDate : `${work.localDate}　${title}`;
  const cut = truncateCodePoints(full, DAILY_WRITE_CHAPTER_TITLE_MAX);
  return { title: cut, truncated: cut !== full };
}

/** 一批新章的排序：localDate 由舊到新；同日有 createdAt 用它，否則 sourceWorkId。 */
export function compareDailyWriteWorks(a: DailyWriteWork, b: DailyWriteWork): number {
  if (a.localDate !== b.localDate) return a.localDate < b.localDate ? -1 : 1;
  if (a.createdAt !== undefined && b.createdAt !== undefined && a.createdAt !== b.createdAt) {
    return a.createdAt < b.createdAt ? -1 : 1;
  }
  if (a.sourceWorkId === b.sourceWorkId) return 0;
  return a.sourceWorkId < b.sourceWorkId ? -1 : 1;
}

/* ───────────── 去重與追加計畫 ───────────── */

/** 稿內已記下的一篇（每個 sourceWorkId 一筆，只留最新一次）。 */
export interface DailyWriteRecord {
  sourceWorkId: string;
  latestChapterId: string;
  localDate: string;
  titleAtImport: string;
  payloadFingerprint: string;
  importedAtMs: number;
}

export interface PlannedChapter {
  work: DailyWriteWork;
  chapterTitle: string;
  fingerprint: string;
  isResend: boolean;
}

export interface ReceivePlan {
  /** 依排序的新章（尚未配章 id）。 */
  additions: PlannedChapter[];
  /** 內容雜湊與上次相同而略過的篇數。 */
  skippedUnchanged: number;
  /** 防呆略過的空篇（不建章、不寫紀錄；不對外回報）。 */
  ignoredBlank: number;
}

function uniqueTitle(base: string, taken: Set<string>, suffix: (n: number) => string): string {
  let n = 1;
  let candidate = base;
  while (taken.has(candidate)) {
    n += 1;
    candidate = suffix(n);
  }
  return candidate;
}

/**
 * 依目前稿內紀錄與既有章名，算出這次要新增哪些章。純計算。
 * - 空篇：安全略過，不計入任何回報。
 * - 同一 sourceWorkId、雜湊相同：略過並計入 skippedUnchanged。
 * - 雜湊不同：另存新章，章名加「（再次傳送）」；已被占用就「（再次傳送 2）」往下。
 * - 同一趟裡重複出現的同一 sourceWorkId，以先收到的為準（再比對其後者）。
 */
export function planDailyWriteReceive(
  works: readonly DailyWriteWork[],
  records: ReadonlyMap<string, Pick<DailyWriteRecord, 'payloadFingerprint'>>,
  existingChapterTitles: Iterable<string>,
): ReceivePlan {
  const taken = new Set(existingChapterTitles);
  const latestHash = new Map<string, string>();
  for (const [id, record] of records) latestHash.set(id, record.payloadFingerprint);

  const additions: PlannedChapter[] = [];
  let skippedUnchanged = 0;
  let ignoredBlank = 0;

  for (const work of [...works].sort(compareDailyWriteWorks)) {
    if (isBlankBody(work.body)) {
      ignoredBlank += 1;
      continue;
    }
    const fingerprint = dailyWriteContentHash(work);
    const previous = latestHash.get(work.sourceWorkId);
    if (previous === fingerprint) {
      skippedUnchanged += 1;
      continue;
    }
    const isResend = previous !== undefined;
    const { title: base, truncated } = dailyWriteChapterTitle(work);
    let chapterTitle: string;
    if (isResend) {
      chapterTitle = uniqueTitle(`${base}${DAILY_WRITE_RESEND_SUFFIX}`, taken, (n) =>
        `${base}${DAILY_WRITE_RESEND_SUFFIX.replace('）', ` ${n}）`)}`,
      );
    } else if (truncated) {
      chapterTitle = uniqueTitle(base, taken, (n) => `${base}（${n}）`);
    } else {
      chapterTitle = base;
    }
    taken.add(chapterTitle);
    latestHash.set(work.sourceWorkId, fingerprint);
    additions.push({ work, chapterTitle, fingerprint, isResend });
  }
  return { additions, skippedUnchanged, ignoredBlank };
}

/* ───────────── 尋書與書名編號 ───────────── */

export interface BookCandidate {
  key: string;
  title: string;
  createdAtMs: number;
  /** 稿內附加表的來源標記狀態為 ok。 */
  marked: boolean;
}

/** 多本有標記時採最早建立的那一本；一本都沒有回 null。不合併無標記的同名稿。 */
export function pickDailyWriteBook(books: readonly BookCandidate[]): BookCandidate | null {
  const marked = books.filter((book) => book.marked);
  if (marked.length === 0) return null;
  return [...marked].sort(
    (a, b) => a.createdAtMs - b.createdAtMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  )[0]!;
}

/** 新稿書名：「來自日日寫」被占用就「來自日日寫 2」「來自日日寫 3」…。 */
export function nextDailyWriteBookTitle(usedTitles: Iterable<string>): string {
  const used = new Set(usedTitles);
  let n = 1;
  let candidate = DAILY_WRITE_BOOK_TITLE;
  while (used.has(candidate)) {
    n += 1;
    candidate = `${DAILY_WRITE_BOOK_TITLE} ${n}`;
  }
  return candidate;
}
