/**
 * WO-146：專有名詞自動補全外部 store 與 textarea 事件綁定器。
 *
 * 效能與隔離設計：
 * - 以 useSyncExternalStore 讓 TermAutocompleteBar 自己訂閱狀態，打字時 EditorPane 零重畫。
 * - 組字期間（compositionstart .. compositionend）完全不比對，並立即清空提示。
 * - 同一影格多次輸入或選取變動透過 requestAnimationFrame 合併為一次比對。
 * - 不攔截 keydown（Enter／Tab），不呼叫 measureCaret。
 */
import {
  EMPTY_AUTOCOMPLETE_MATCH,
  matchTermAtSelection,
  sameAutocompleteMatch,
  type AutocompleteMatch,
  type TermAutocompleteIndex,
} from '../domain/termAutocomplete';

export const TERM_AUTOCOMPLETE_BAR_TESTID = 'term-autocomplete-bar';

export interface TermAutocompleteStore {
  getSnapshot(): AutocompleteMatch;
  subscribe(listener: () => void): () => void;
  setMatch(next: AutocompleteMatch): void;
  clear(): void;
  getNotifyCount(): number;
}

export function createTermAutocompleteStore(
  initial: AutocompleteMatch = EMPTY_AUTOCOMPLETE_MATCH,
): TermAutocompleteStore {
  let snapshot: AutocompleteMatch = initial;
  const listeners = new Set<() => void>();
  let notifyCount = 0;

  return {
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setMatch(next) {
      if (sameAutocompleteMatch(snapshot, next)) return;
      snapshot = next;
      notifyCount += 1;
      listeners.forEach((listener) => listener());
    },
    clear() {
      if (snapshot.kind === 'none') return;
      snapshot = EMPTY_AUTOCOMPLETE_MATCH;
      notifyCount += 1;
      listeners.forEach((listener) => listener());
    },
    getNotifyCount() {
      return notifyCount;
    },
  };
}

export interface AutocompleteTextareaLike extends EventTarget {
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
}

export interface BindTermAutocompleteOptions {
  textarea: AutocompleteTextareaLike;
  doc: {
    readonly activeElement: unknown;
    addEventListener: Document['addEventListener'];
    removeEventListener: Document['removeEventListener'];
  };
  store: TermAutocompleteStore;
  getIndex: () => TermAutocompleteIndex;
  isComposing: () => boolean;
  isDisabled: () => boolean;
  matcher?: typeof matchTermAtSelection;
  requestFrame?: (cb: () => void) => number;
  cancelFrame?: (id: number) => void;
  scheduleMicrotask?: (cb: () => void) => void;
}

export interface TermAutocompleteController {
  syncDisabled(disabled: boolean): void;
  refresh(): void;
  dispose(): void;
}

function defaultRequestFrame(cb: () => void): number {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return window.requestAnimationFrame(cb);
  }
  return setTimeout(cb, 0) as unknown as number;
}

function defaultCancelFrame(id: number): void {
  if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(id);
    return;
  }
  clearTimeout(id);
}

function defaultMicrotask(cb: () => void): void {
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(cb);
  } else {
    Promise.resolve().then(cb);
  }
}

export function bindTermAutocompleteTextarea(
  options: BindTermAutocompleteOptions,
): TermAutocompleteController {
  const {
    textarea,
    doc,
    store,
    getIndex,
    isComposing,
    isDisabled,
    matcher = matchTermAtSelection,
    requestFrame = defaultRequestFrame,
    cancelFrame = defaultCancelFrame,
    scheduleMicrotask = defaultMicrotask,
  } = options;

  let localComposing = false;
  let rafId: number | null = null;
  let disposed = false;

  const cancelPending = () => {
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  };

  const evaluateNow = () => {
    if (disposed) return;
    if (localComposing || isComposing() || isDisabled() || doc.activeElement !== textarea) {
      store.clear();
      return;
    }
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? start;
    const next = matcher(getIndex(), textarea.value, start, end);
    store.setMatch(next);
  };

  const scheduleEvaluate = () => {
    if (disposed) return;
    if (localComposing || isComposing() || isDisabled()) {
      cancelPending();
      store.clear();
      return;
    }
    if (rafId !== null) return;
    rafId = requestFrame(() => {
      rafId = null;
      evaluateNow();
    });
  };

  const onCompositionStart = () => {
    localComposing = true;
    cancelPending();
    store.clear();
  };

  const onCompositionEnd = () => {
    localComposing = false;
    // 排在 useWritingSurface 的 compositionend microtask 之後再評估
    scheduleMicrotask(() => {
      if (!disposed) scheduleEvaluate();
    });
  };

  const onInput = (event: Event) => {
    const input = event as InputEvent;
    if (
      localComposing ||
      isComposing() ||
      input.isComposing ||
      input.inputType === 'insertCompositionText' ||
      input.inputType === 'deleteCompositionText'
    ) {
      return;
    }
    scheduleEvaluate();
  };

  const onCaretEvent = () => {
    if (localComposing || isComposing()) return;
    scheduleEvaluate();
  };

  const onBlur = (event: Event) => {
    const related = (event as FocusEvent).relatedTarget as { closest?: (selector: string) => unknown } | null;
    if (related && typeof related.closest === 'function' && related.closest(`[data-testid="${TERM_AUTOCOMPLETE_BAR_TESTID}"]`)) {
      return;
    }
    cancelPending();
    store.clear();
  };

  const onSelectionChange = () => {
    if (doc.activeElement !== textarea || localComposing || isComposing()) return;
    scheduleEvaluate();
  };

  textarea.addEventListener('compositionstart', onCompositionStart);
  textarea.addEventListener('compositionend', onCompositionEnd);
  textarea.addEventListener('input', onInput);
  textarea.addEventListener('keyup', onCaretEvent);
  textarea.addEventListener('click', onCaretEvent);
  textarea.addEventListener('focus', onCaretEvent);
  textarea.addEventListener('blur', onBlur);
  doc.addEventListener('selectionchange', onSelectionChange);

  // 若掛載當下正文已經聚焦且沒有停用，立刻同步評估一次
  if (!isDisabled() && !isComposing() && doc.activeElement === textarea) {
    scheduleEvaluate();
  }

  return {
    syncDisabled(disabled) {
      if (disabled) {
        cancelPending();
        store.clear();
      } else {
        scheduleEvaluate();
      }
    },
    refresh() {
      scheduleEvaluate();
    },
    dispose() {
      disposed = true;
      cancelPending();
      textarea.removeEventListener('compositionstart', onCompositionStart);
      textarea.removeEventListener('compositionend', onCompositionEnd);
      textarea.removeEventListener('input', onInput);
      textarea.removeEventListener('keyup', onCaretEvent);
      textarea.removeEventListener('click', onCaretEvent);
      textarea.removeEventListener('focus', onCaretEvent);
      textarea.removeEventListener('blur', onBlur);
      doc.removeEventListener('selectionchange', onSelectionChange);
      store.clear();
    },
  };
}
