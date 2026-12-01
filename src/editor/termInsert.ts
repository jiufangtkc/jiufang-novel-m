/**
 * WO-146：點擊補全候選時，把游標前剛輸入的那一截替換成完整卡片名稱。
 *
 * 比照 editor/symbolInsert.ts：
 * - 主路徑：選取游標前 matchedLength 字元後用 document.execCommand('insertText') 一次替換，
 *   走原生復原堆疊，按一次復原即回到補全前那一截。
 * - 後備路徑：execCommand 不可用或未生效時改用 setRangeText 並手動走與 onInput 相同流程。
 * - 效能：成功驗證只讀局部 slice（O(title.length)），絕不比對整章字串；不呼叫 measureCaret。
 */

export type ApplyTermResult = 'inserted' | 'composing' | 'stale' | 'unavailable';

export interface TermInsertTarget {
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  readOnly?: boolean;
  disabled?: boolean;
  setRangeText(text: string, start: number, end: number, mode: 'end'): void;
  setSelectionRange(start: number, end: number): void;
  focus(options?: { preventScroll?: boolean }): void;
}

export interface TermInsertDeps {
  target: TermInsertTarget | null;
  isComposing: () => boolean;
  isFocused: () => boolean;
  /** document.execCommand('insertText', false, text) 的包裝；沒有就走後備路徑。 */
  execInsert?: (text: string) => boolean;
  /** 後備路徑：內容已改，請走與 onInput 相同的處理（含刪稿暫存追蹤）。 */
  onFallbackInput: (selection: { start: number; end: number }) => void;
}

export function applyTermCompletion(
  params: { title: string; matchedLength: number; matchedPrefix: string },
  deps: TermInsertDeps,
): ApplyTermResult {
  const { target } = deps;
  if (!target || target.readOnly || target.disabled) return 'unavailable';
  if (deps.isComposing()) return 'composing';

  const rememberedStart = target.selectionStart ?? target.value.length;
  const rememberedEnd = target.selectionEnd ?? rememberedStart;
  if (!deps.isFocused()) {
    try {
      target.focus({ preventScroll: true });
    } catch {
      target.focus();
    }
    target.setSelectionRange(rememberedStart, rememberedEnd);
  }

  const start = Math.min(rememberedStart, target.value.length);
  const end = Math.min(Math.max(rememberedEnd, start), target.value.length);
  if (start !== end || params.matchedLength <= 0 || start < params.matchedLength) {
    return 'stale';
  }

  const replaceStart = start - params.matchedLength;
  const currentPrefix = target.value.slice(replaceStart, start);
  if (currentPrefix.toLowerCase() !== params.matchedPrefix.toLowerCase()) {
    return 'stale';
  }

  const beforeLength = target.value.length;
  const expectedLength = beforeLength - params.matchedLength + params.title.length;
  target.setSelectionRange(replaceStart, start);

  let done = false;
  if (deps.execInsert) {
    let ok = false;
    try {
      ok = deps.execInsert(params.title);
    } catch {
      ok = false;
    }
    done =
      ok &&
      target.value.length === expectedLength &&
      target.value.slice(replaceStart, replaceStart + params.title.length) === params.title;
  }

  const nextCaret = replaceStart + params.title.length;
  if (!done) {
    target.setRangeText(params.title, replaceStart, start, 'end');
    target.setSelectionRange(nextCaret, nextCaret);
    deps.onFallbackInput({ start: replaceStart, end: start });
  } else if (target.selectionStart !== nextCaret || target.selectionEnd !== nextCaret) {
    target.setSelectionRange(nextCaret, nextCaret);
  }

  return 'inserted';
}
