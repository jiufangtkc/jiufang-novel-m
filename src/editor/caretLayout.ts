/**
 * WO-147 H1：游標位置量測。
 *
 * 以前每量一次，就把「游標前整段前文」放進隱藏鏡像排版，寫在十萬字章末時每個字都排十萬字。
 * 現在把正文以換行為界切成段落、每約 CARET_CHUNK_CHARS 字記一個檢查點（累積高度）。
 * 段落之間排版互不影響，所以高度可以逐段相加；量游標時只排版「最近檢查點之後」的那一小段。
 * 改字時只丟掉改動位置之後的檢查點。
 */

const MIRROR_FIELDS = [
  'boxSizing',
  'width',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'lineHeight',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
] as const;

/** 每個檢查點大約相隔的字數（以段落為界）。遠大於一屏，又遠小於大章。 */
export const CARET_CHUNK_CHARS = 4000;
/** 游標前還沒量過的前文不超過這個長度，就當場量完；超過則分段在背景補量。 */
export const CARET_INLINE_GAP_CHARS = 12000;
/** 標記游標那一段最多放進鏡像的選取字數（全選時不要把整章放進去）。 */
const MARKER_TEXT_MAX = 200;

interface CheckPoint {
  /** 段落邊界（換行字元之後）的字元位置。 */
  pos: number;
  /** 從正文內容頂端到這個位置的高度（不含上內距）。 */
  top: number;
}

interface LayoutCache {
  key: string;
  /** 已量過的前文，用來確認前文沒被改過。 */
  text: string;
  points: CheckPoint[];
  catchingUp: boolean;
}

const caches = new WeakMap<HTMLTextAreaElement, LayoutCache>();

function styleKey(style: CSSStyleDeclaration): string {
  return MIRROR_FIELDS.map((field) => style[field]).join('|');
}

function newMirror(style: CSSStyleDeclaration): HTMLDivElement {
  const mirror = document.createElement('div');
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.left = '-9999px';
  mirror.style.top = '0';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';
  mirror.style.overflow = 'hidden';
  for (const field of MIRROR_FIELDS) {
    mirror.style[field] = style[field];
  }
  return mirror;
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
  return i;
}

/** 前文有改就只保留改動位置之前的檢查點；樣式（寬度、字型）變了就全部重來。 */
function syncCache(textarea: HTMLTextAreaElement, value: string, style: CSSStyleDeclaration): LayoutCache {
  const key = styleKey(style);
  let cache = caches.get(textarea);
  if (!cache || cache.key !== key) {
    cache = { key, text: '', points: [{ pos: 0, top: 0 }], catchingUp: false };
    caches.set(textarea, cache);
    return cache;
  }
  if (!value.startsWith(cache.text)) {
    const common = commonPrefixLength(value, cache.text);
    while (cache.points.length > 1 && cache.points[cache.points.length - 1].pos > common) cache.points.pop();
    cache.text = cache.text.slice(0, cache.points[cache.points.length - 1].pos);
  }
  return cache;
}

/**
 * 往前多量一段（以換行為界，約 CARET_CHUNK_CHARS 字）。limit 之內沒有下一個段落邊界就回傳 false。
 */
function advanceOne(cache: LayoutCache, value: string, style: CSSStyleDeclaration, limit: number): boolean {
  const last = cache.points[cache.points.length - 1];
  if (last.pos >= limit) return false;
  const target = last.pos + CARET_CHUNK_CHARS;
  let end = target >= limit ? limit : value.indexOf('\n', target) + 1;
  if (end <= 0 || end > limit) end = limit;
  if (end <= last.pos || value.charCodeAt(end - 1) !== 10) return false;
  const padTop = Number.parseFloat(style.paddingTop) || 0;
  const mirror = newMirror(style);
  mirror.textContent = value.slice(last.pos, end);
  const marker = document.createElement('span');
  marker.textContent = '​';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const height = marker.offsetTop - padTop;
  mirror.remove();
  cache.points.push({ pos: end, top: last.top + height });
  cache.text = value.slice(0, end);
  return true;
}

function paragraphStart(value: string, index: number): number {
  return index <= 0 ? 0 : value.lastIndexOf('\n', index - 1) + 1;
}

/** 在背景一段一段補量，直到游標所在段落之前都量好。不阻塞打字。 */
function catchUpLater(textarea: HTMLTextAreaElement, cache: LayoutCache): void {
  if (cache.catchingUp) return;
  cache.catchingUp = true;
  const step = () => {
    const value = textarea.value;
    const style = getComputedStyle(textarea);
    if (syncCache(textarea, value, style) !== cache) {
      cache.catchingUp = false;
      return;
    }
    const limit = paragraphStart(value, textarea.selectionStart ?? 0);
    if (!advanceOne(cache, value, style, limit)) {
      cache.catchingUp = false;
      return;
    }
    setTimeout(step, 0);
  };
  setTimeout(step, 0);
}

/**
 * 游標那一行的位置。只把「游標所在段落」加上最近檢查點之後的少量前文放進鏡像排版，
 * 更前面的高度來自快取。還沒量到游標前時（開大章後的前幾次輸入）回傳 null，
 * 交給瀏覽器自己捲，背景補量完才開始精準。
 */
export function measureCaret(
  textarea: HTMLTextAreaElement,
  options?: { deferLarge?: boolean },
): { top: number; height: number } | null {
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  if (start === null || end === null) return null;
  const value = textarea.value;
  const style = getComputedStyle(textarea);
  const cache = syncCache(textarea, value, style);
  const pStart = paragraphStart(value, start);
  const lastPos = cache.points[cache.points.length - 1].pos;
  // 打字當下（deferLarge）遇到還沒量過的大段前文，不當場量，改背景補；其他呼叫（跳到搜尋結果等）要精準，照常量完。
  if (options?.deferLarge && pStart - lastPos > CARET_INLINE_GAP_CHARS) {
    catchUpLater(textarea, cache);
    return null;
  }
  while (cache.points[cache.points.length - 1].pos < pStart) {
    if (!advanceOne(cache, value, style, pStart)) break;
  }
  let base = cache.points[0];
  for (const point of cache.points) {
    if (point.pos <= pStart) base = point;
    else break;
  }
  const mirror = newMirror(style);
  mirror.textContent = value.slice(base.pos, start);
  const marker = document.createElement('span');
  marker.textContent = value.slice(start, Math.min(end, start + MARKER_TEXT_MAX)) || '​';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const top = base.top + marker.offsetTop;
  const height = marker.offsetHeight || Number.parseFloat(style.lineHeight) || 28;
  mirror.remove();
  return { top, height };
}

/**
 * 目前畫面看得到的那一段正文（以段落為界，上下各多留約一屏）。
 * 回傳字元範圍，以及這一段頂端相對於正文內容頂端的高度。供半形底線只畫看得到的部分。
 */
export function visibleTextWindow(textarea: HTMLTextAreaElement): {
  start: number;
  end: number;
  top: number;
  /** 這一段底端的高度；畫到正文結尾時為 Infinity。 */
  bottom: number;
} {
  const value = textarea.value;
  const style = getComputedStyle(textarea);
  const cache = syncCache(textarea, value, style);
  const viewTop = Math.max(0, textarea.scrollTop - textarea.clientHeight);
  const viewBottom = textarea.scrollTop + textarea.clientHeight * 2;
  while (cache.points[cache.points.length - 1].top < viewBottom) {
    if (!advanceOne(cache, value, style, value.length)) break;
  }
  let startPoint = cache.points[0];
  for (const point of cache.points) {
    if (point.top <= viewTop) startPoint = point;
    else break;
  }
  let endPos = value.length;
  let endTop = Number.POSITIVE_INFINITY;
  for (const point of cache.points) {
    if (point.top >= viewBottom && point.pos > startPoint.pos) {
      endPos = point.pos;
      endTop = point.top;
      break;
    }
  }
  return { start: startPoint.pos, end: endPos, top: startPoint.top, bottom: endTop };
}
