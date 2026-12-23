import { useEffect, useRef, useState } from 'react';
import { clipForBook, rememberBookClip } from './bookClip';
import { decidePaste } from './clipboardPolicy';
import { EDITOR_COPIED_TOAST, EDITOR_CUT_TOAST, EDITOR_PASTE_BLOCKED_TOAST } from '../copy/userFacing';
import { setLiveFlusher, setLiveReader } from './liveDraft';
import { createRevealScheduler } from './caret';
import { requestStashFlushNow } from '../state/stashFlush';
import { decideEnterKey, IME_ENTER_WINDOW_MS, removeSpuriousLineBreak } from './enterGuard';
import { createIdleGate, IDLE_MS } from './idleGate';
import { classifyTextDelta, type TextChangeSource, type TextDelta } from '../domain/writingLog';
import { textForBoundChapter } from './chapterSurface';
import { createTrashCaptureTracker, type TrashCapturePayload } from './trashCapture';
import { createTrashUndoSync } from './trashUndoSync';
import { insertSymbolInto, type InsertSymbolResult } from './symbolInsert';
import { createWrapTracker } from './symbolWrap';
import { classifyEdit, createUndoHistory, type EditKind } from '../screens/editorUndoHistory';

export interface CommitTextOptions {
  countForToday?: boolean;
  excludedWordDelta?: number;
}

interface WritingSurfaceOptions {
  bookId: string;
  chapterId: string;
  openingText: string;
  onCommit: (text: string, options?: CommitTextOptions) => void;
  onLarge: (delta: TextDelta) => void;
  onDuration: (seconds: number) => void;
  onToast: (message: string) => void;
  onUserEdit?: () => void;
  /** WO-170：書內匯入的復原期內，改字要立刻送進狀態（不等停筆），復原鈕才會當場收起。 */
  commitAtOnce?: boolean;
  onTrashCapture?: (payload: TrashCapturePayload) => string | null;
  onTrashUndo?: (itemId: string) => void;
  /** WO-146：自動補全後備路徑（沒有 execCommand 時）走與一般輸入相同的處理（不另呼叫 revealCaret）。 */
  fallbackInputRef?: { current: ((selection: { start: number; end: number }) => void) | null };
}

function wrapSymbolsOf(record: { left: string; right: string } | null) {
  return record ? { left: record.left, right: record.right } : undefined;
}

export type HistoryStepResult ='done' | 'empty' | 'composing';

export function useWritingSurface({
  bookId,
  chapterId,
  openingText,
  onCommit,
  onLarge,
  onDuration,
  onToast,
  onUserEdit,
  commitAtOnce = false,
  onTrashCapture,
  onTrashUndo,
  fallbackInputRef,
}: WritingSurfaceOptions) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [dirty, setDirty] = useState(false);
  const onCommitRef = useRef(onCommit);
  const onLargeRef = useRef(onLarge);
  const onDurationRef = useRef(onDuration);
  const onToastRef = useRef(onToast);
  const onUserEditRef = useRef(onUserEdit);
  const commitAtOnceRef = useRef(commitAtOnce);
  commitAtOnceRef.current = commitAtOnce;
  const onTrashCaptureRef = useRef(onTrashCapture);
  const onTrashUndoRef = useRef(onTrashUndo);
  onCommitRef.current = onCommit;
  onLargeRef.current = onLarge;
  onDurationRef.current = onDuration;
  onToastRef.current = onToast;
  onUserEditRef.current = onUserEdit;
  onTrashCaptureRef.current = onTrashCapture;
  onTrashUndoRef.current = onTrashUndo;
  const openingRef = useRef(openingText);
  openingRef.current = openingText;
  /**
   * WO-76 乙段：按「改成全形」或「復原」時整段換掉這一章正文。
   * 組字中不換（回傳 false）。換完立刻走既有 commit-text，字數照甲段算法更新。
   */
  const replaceRef = useRef<(next: string, caret: number, options?: { countForToday?: boolean }) => boolean>(() => false);
  /** WO-173：正文自己的復原／重做。done＝已套用、empty＝沒有可走的步、composing＝組字中不動。 */
  const historyStepRef = useRef<(direction: 'undo' | 'redo') => HistoryStepResult>(() => 'empty');
  /** 刪稿暫存放回、手動移入暫存之後，這一章的 undo 紀錄安全重置（見 EditorPane）。 */
  const resetHistoryRef = useRef<() => void>(() => {});
  /** 名詞補全等「程式幫你插字」：下一次輸入獨立成一步。 */
  const markBreakRef = useRef<() => void>(() => {});
  const historyRef = useRef(createUndoHistory());
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  /** WO-142：全形標點列插入符號（像打字一樣，不是整章替換）。 */
  const insertSymbolRef = useRef<(symbolId: string) => InsertSymbolResult>(() => 'unavailable');

  useEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    const boundText = textForBoundChapter({
      boundChapterId: textarea.dataset.boundChapter || null,
      screenText: textarea.value,
      nextChapterId: chapterId,
      storedText: openingRef.current,
    });
    if (textarea.value !== boundText) textarea.value = boundText;
    textarea.dataset.boundChapter = chapterId;
    const commit = onCommitRef.current;
    const noteLarge = onLargeRef.current;
    const addDuration = onDurationRef.current;
    const toast = onToastRef.current;
    const composing = { current: false };
    const reveal = createRevealScheduler(textarea, () => !composing.current);
    const lastEnd = { current: null as number | null };
    const spurious = { current: false };
    const source = { current: 'type' as TextChangeSource };
    const latest = { current: textarea.value };
    const lock = { current: false };
    const trashCapture = createTrashCaptureTracker();
    const wrapTracker = createWrapTracker();
    // WO-173：正文自己的復原紀錄。每個「書＋章」一份，換章就重新開始。
    const history = historyRef.current;
    history.bind(`${bookId}/${chapterId}`, textarea.value);
    const syncHistoryState = () => {
      const next = { canUndo: history.canUndo(), canRedo: history.canRedo() };
      setHistoryState((prev) =>
        prev.canUndo === next.canUndo && prev.canRedo === next.canRedo ? prev : next,
      );
    };
    syncHistoryState();
    /** 動手之前的游標；記在上一步，復原後游標就回到動手的地方。 */
    let selBefore: { start: number; end: number } | null = null;
    const noteSelection = (start: number, end: number) => {
      selBefore = { start, end };
      trashCapture.noteSelection(start, end, latest.current.length);
    };
    /** 符號列、補全這類「程式幫你插字」的輸入，要獨立成一步。 */
    let breakNext = false;
    let applyingHistory = false;
    resetHistoryRef.current = () => {
      history.reset(textarea.value, textarea.selectionStart ?? 0, textarea.selectionEnd ?? 0);
      breakNext = false;
      selBefore = null;
      syncHistoryState();
    };
    markBreakRef.current = () => {
      breakNext = true;
    };
    const recordHistory = (
      kind: EditKind,
      uncounted = false,
      wrap?: { left: string; right: string },
    ) => {
      if (applyingHistory) return;
      history.record(
        textarea.value,
        textarea.selectionStart ?? 0,
        textarea.selectionEnd ?? 0,
        breakNext ? 'break' : kind,
        selBefore ?? undefined,
        uncounted,
        wrap,
      );
      breakNext = false;
      selBefore = null;
      syncHistoryState();
    };
    let pendingUncountedDelta = 0;
    // WO-178：刪稿暫存與復原紀錄的單一事實來源（兩條撤回路徑都經過它，同一筆最多撤回／抵銷一次）
    const trashSync = createTrashUndoSync({
      history,
      tracker: trashCapture,
      chapterId,
      capture: (payload) => onTrashCaptureRef.current?.(payload) ?? null,
      remove: (itemId) => onTrashUndoRef.current?.(itemId),
      addExcluded: (delta) => {
        pendingUncountedDelta += delta;
      },
      now: () => Date.now(),
    });
    const gate = createIdleGate(IDLE_MS);
    const consumePendingUncountedDelta = (cancelIdle = false) => {
      const excludedWordDelta = pendingUncountedDelta;
      pendingUncountedDelta = 0;
      if (cancelIdle && !composing.current) gate.cancel();
      return excludedWordDelta;
    };
    setLiveReader(
      () => ({ projectId: bookId, chapterId, text: textarea.value }),
      () => composing.current,
      () => pendingUncountedDelta,
      () => consumePendingUncountedDelta(true),
    );
    setLiveFlusher(() => {
      if (composing.current) return false;
      gate.cancel();
      flush();
      return true;
    });
    let lastActivity = 0;
    let billedUntil = 0;

    const bill = () => {
      if (!lastActivity) return;
      const now = Date.now();
      const end = Math.min(now, lastActivity + 60_000);
      const seconds = Math.max(0, Math.round((end - billedUntil) / 1000));
      billedUntil = now;
      if (seconds > 0) addDuration(seconds);
    };

    const mark = () => {
      const now = Date.now();
      if (!lastActivity) billedUntil = now;
      lastActivity = now;
    };

    const flush = (fromCleanup = false) => {
      if (composing.current) return;
      bill();
      const excludedWordDelta = consumePendingUncountedDelta(false);
      commit(
        textarea.value,
        excludedWordDelta !== 0 ? { excludedWordDelta } : undefined,
      );
      if (!fromCleanup) setDirty(false);
    };

    const flushUncounted = () => {
      bill();
      pendingUncountedDelta = 0;
      commit(textarea.value, { countForToday: false });
      setDirty(false);
    };

    const process = (nextSource?: TextChangeSource) => {
      if (composing.current) return;
      const next = textarea.value;
      if (next === latest.current) return;
      const effectiveSource = nextSource ?? source.current;
      const before = latest.current;
      // WO-142：包選取的成對符號（及其復原／重做）只算左右兩個符號，不當成大量貼上或刪除。
      const wrap = wrapTracker.resolve(before, next);
      const delta = wrap ? wrap.delta : classifyTextDelta(before, next, { source: effectiveSource });
      const prevAutoTrash = trashCapture.getLastAutoTrash();
      if (wrap) trashCapture.suppressNextCapture();
      const trashOutcome = trashCapture.handleEdit({
        chapterId,
        before,
        after: next,
        source: effectiveSource,
        nowMs: Date.now(),
      });
      if (wrap) trashCapture.releaseSuppress();
      latest.current = next;
      source.current = 'type';
      recordHistory(
        classifyEdit(
          before,
          next,
          effectiveSource === 'paste' || effectiveSource === 'drop'
            ? 'paste'
            : effectiveSource === 'composition'
              ? 'composition'
              : 'type',
        ),
        false,
        // 包選取：記在這一步上。包完又打了字，wrapTracker 的記憶會被清掉，之後 undo／redo 靠這個標記
        wrap?.kind === 'apply' ? wrapSymbolsOf(wrapTracker.peek().last) : undefined,
      );
      mark();
      if (delta.largeInsert || delta.largeDelete) noteLarge(delta);
      if (trashOutcome.kind === 'undo') {
        trashSync.legacyUndone(trashOutcome.itemId, prevAutoTrash);
      } else if (trashOutcome.kind === 'capture') {
        const capturedId = onTrashCaptureRef.current?.(trashOutcome.payload) ?? null;
        if (capturedId) trashSync.captured(next, capturedId, trashOutcome.payload);
      }
      setDirty(true);
    };

    const fixSpurious = () => {
      if (!spurious.current || composing.current) return;
      spurious.current = false;
      const caret = textarea.selectionStart ?? textarea.value.length;
      const fixed = removeSpuriousLineBreak(textarea.value, caret);
      if (!fixed) return;
      textarea.value = fixed.value;
      textarea.setSelectionRange(fixed.caret, fixed.caret);
      process('type');
    };

    // 一般：停筆 IDLE_MS 後才送出。書內匯入復原期內：這一下輸入就送（組字中 gate 會自己擋）。
    const scheduleFlush = () => {
      gate.schedule(() => flush());
      if (commitAtOnceRef.current) gate.flush();
    };

    const applyPaste = (incoming: string | null) => {
      if (lock.current) return;
      lock.current = true;
      window.setTimeout(() => {
        lock.current = false;
      }, 0);
      const decision = decidePaste(incoming, clipForBook(bookId), composing.current);
      if (decision.action === 'ignore-composing') return;
      if (decision.action === 'block') {
        toast(EDITOR_PASTE_BLOCKED_TOAST);
        return;
      }
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? start;
      noteSelection(start, end);
      source.current = 'paste';
      textarea.setRangeText(decision.text, start, end, 'end');
      onUserEditRef.current?.();
      process('paste');
      textarea.focus();
      reveal.request('force');
      scheduleFlush();
    };

    /** 正文被紀錄以外的路徑換掉（例如存著的字在別處被改）：從現在這份字重新開始，不讓復原把舊字倒回來。 */
    const ensureHistorySynced = () => {
      const top = history.current();
      if (top && top.text === textarea.value) return;
      history.reset(textarea.value, textarea.selectionStart ?? 0, textarea.selectionEnd ?? 0);
      syncHistoryState();
    };

    replaceRef.current = (next: string, caret: number, options?: { countForToday?: boolean }) => {
      if (composing.current) return false;
      if (options?.countForToday === false) {
        gate.cancel();
        flush();
      }
      const scrollTop = textarea.scrollTop;
      const hadFocus = document.activeElement === textarea;
      ensureHistorySynced();
      noteSelection(textarea.selectionStart ?? 0, textarea.selectionEnd ?? 0);
      textarea.value = next;
      textarea.setSelectionRange(caret, caret);
      textarea.scrollTop = scrollTop;
      // 不算成「大量文字出現」：只是同一章的標點換成全形，前後字數由 commit-text 相減。
      trashCapture.clear();
      latest.current = next;
      source.current = 'type';
      // WO-173：程式改寫正文（全形標點、找與取代、版本還原…）獨立一步
      recordHistory('break', options?.countForToday === false);
      mark();
      gate.cancel();
      if (options?.countForToday === false) {
        flushUncounted();
      } else {
        flush();
      }
      if (hadFocus) reveal.request('force');
      return true;
    };

    const onCompositionStart = () => {
      composing.current = true;
      noteSelection(textarea.selectionStart ?? 0, textarea.selectionEnd ?? 0);
      gate.setComposing(true);
      onUserEditRef.current?.();
    };
    const onCompositionEnd = (event: CompositionEvent) => {
      composing.current = false;
      lastEnd.current = event.timeStamp;
      gate.setComposing(false);
      queueMicrotask(() => {
        fixSpurious();
        process('composition');
        scheduleFlush();
        reveal.request('input');
      });
    };
    // WO-173：復原／重做。字與游標還原後，走和打字、原生復原相同的 process／自動暫存流程。
    // （放在 onCompositionEnd 之後：既有守衛要求 replaceRef 到 onCompositionStart 之間不得出現 process()）
    historyStepRef.current = (direction) => {
      if (composing.current) return 'composing';
      ensureHistorySynced();
      // 原本那次改動就不計入今日字數（版本還原等）：復原與重做照同一個規則，和 replaceRef 的做法一樣。
      const uncounted = history.peekUncounted(direction);
      const stepWrap = history.peekWrap(direction);
      // WO-178：離開的這一步若綁著刪稿暫存（復原，或重做跨進原生復原撤回暫存那一步），確定真的有得走再撤回
      const departing = trashSync.departing(direction);
      const textBefore = textarea.value;
      const entry = direction === 'undo' ? history.undo() : history.redo();
      if (!entry) return 'empty';
      if (stepWrap) {
        // 這一步是「包選取」：整段字還在，只多或少兩個符號。把這筆記回 wrapTracker，
        // process 就會照 WO-142 的規則只算兩個符號、不當成大段刪除收進刪稿暫存（不靠已被清掉的舊記憶）。
        const wrapped = direction === 'undo' ? textBefore : entry.text;
        const unwrapped = direction === 'undo' ? entry.text : textBefore;
        wrapTracker.remember({
          beforeText: unwrapped,
          afterText: wrapped,
          left: stepWrap.left,
          right: stepWrap.right,
        });
      }
      if (uncounted) {
        gate.cancel();
        flush();
      }
      const scrollTop = textarea.scrollTop;
      textarea.value = entry.text;
      textarea.setSelectionRange(entry.start, entry.end);
      textarea.scrollTop = scrollTop;
      if (uncounted) {
        trashCapture.clear();
        latest.current = entry.text;
        source.current = 'type';
        mark();
        gate.cancel();
        flushUncounted();
      } else {
        applyingHistory = true;
        // undo 把剛打的字或貼的字拿掉，不當成「刪掉一大段」收進刪稿暫存（redo 還拿得回來）；
        // 刪稿自動撤回的判斷照舊（它在這之前比對）。
        // redo 是真的把一段字再刪掉，照一般刪除處理，大段刪除仍會自動收進刪稿暫存，不會憑空消失。
        // WO-178：以復原紀錄上的綁定為準撤回暫存與字數（復原離開綁定步驟，或重做跨進「原生復原撤回暫存」的那一步）；
        // 同步忘掉追蹤器的「最近一筆」，舊路徑不會再撤回一次
        trashSync.retract(departing);
        // 抵達的那一步原本收過暫存、現在不在（重做，或復原回到刪除之後）：不靠前後文 diff 猜，
        // 暫停自動收集，走完後用綁定記下的原文重建同一段暫存
        const recreate = trashSync.needsRecreate();
        if (direction === 'undo') {
          trashCapture.noteHistoryUndo();
          trashCapture.suppressNextCapture();
        } else if (recreate) {
          trashCapture.suppressNextCapture();
        }
        try {
          onUserEditRef.current?.();
          process('type');
        } finally {
          trashCapture.releaseSuppress();
          applyingHistory = false;
        }
        if (recreate) trashSync.recreate(entry.text);
        scheduleFlush();
      }
      reveal.request('force');
      syncHistoryState();
      return 'done';
    };
    // WO-142：全形標點列插入（放在 onCompositionEnd 之後，避免落在既有守衛切的 replaceRef 區塊內）
    insertSymbolRef.current = (symbolId: string) => {
      breakNext = true;
      const result = insertSymbolInto(symbolId, {
        target: textarea,
        isComposing: () => composing.current,
        isFocused: () => document.activeElement === textarea,
        execInsert:
          typeof document !== 'undefined' && typeof document.execCommand === 'function'
            ? (text) => document.execCommand('insertText', false, text)
            : undefined,
        beginWrap: (record) => wrapTracker.begin(record),
        endWrap: () => wrapTracker.end(),
        onFallbackInput: ({ start, end }) => {
          // 後備路徑：沒有真的 beforeinput／input，手動做與 onInput 相同的事。
          noteSelection(start, end);
          onUserEditRef.current?.();
          process('type');
          scheduleFlush();
          reveal.request('force');
        },
        onCaretMoved: () => reveal.request('force'),
      });
      // 成對符號：input 記錄時游標還在符號後面，插完才被移到中間。
      // 全部做完後，把紀錄這一步的游標改成最終位置，redo 才會停在「」之間。
      if (result === 'inserted' && history.current()?.text === textarea.value) {
        history.setSelection(textarea.selectionStart ?? 0, textarea.selectionEnd ?? 0);
      }
      return result;
    };
    if (fallbackInputRef) {
      fallbackInputRef.current = ({ start, end }) => {
        noteSelection(start, end);
        onUserEditRef.current?.();
        process('type');
        scheduleFlush();
      };
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // WO-173：Ctrl/Cmd+Z 復原；Ctrl+Y、Ctrl/Cmd+Shift+Z 重做。一律不給瀏覽器原生的，免得兩套紀錄打架。
      // 組字中不攔，交給輸入法。
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing && !composing.current) {
        const key = event.key.toLowerCase();
        const isUndo = key === 'z' && !event.shiftKey;
        const isRedo = (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey);
        if (isUndo || isRedo) {
          event.preventDefault();
          historyStepRef.current(isUndo ? 'undo' : 'redo');
          return;
        }
      }
      const decision = decideEnterKey({
        key: event.key,
        isComposing: event.isComposing,
        keyCode: event.keyCode,
        timeStamp: event.timeStamp,
        lastCompositionEndTimeStamp: lastEnd.current,
        composingFlag: composing.current,
      });
      if (decision.blockNewline) event.preventDefault();
    };
    const onBeforeInput = (event: InputEvent) => {
      const near =
        lastEnd.current !== null &&
        Math.abs(event.timeStamp - lastEnd.current) <= IME_ENTER_WINDOW_MS;
      if (
        (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph') &&
        (composing.current || event.isComposing || near)
      ) {
        if (event.cancelable) event.preventDefault();
        else spurious.current = true;
        return;
      }
      if (event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop') {
        if (event.cancelable) event.preventDefault();
        const incoming = event.dataTransfer?.getData('text/plain') ?? event.data;
        applyPaste(incoming ?? null);
        return;
      }
      if (event.inputType === 'historyUndo') {
        trashCapture.noteHistoryUndo();
        return;
      }
      if (!composing.current && !event.isComposing) {
        noteSelection(textarea.selectionStart ?? 0, textarea.selectionEnd ?? 0);
      }
    };
    const selectedText = () => {
      const start = textarea.selectionStart ?? 0;
      const end = textarea.selectionEnd ?? 0;
      return textarea.value.slice(start, end);
    };
    const onCopy = (event: ClipboardEvent) => {
      const text = selectedText();
      if (!text) return;
      event.preventDefault();
      rememberBookClip(bookId, { text });
      event.clipboardData?.setData('text/plain', text);
      toast(EDITOR_COPIED_TOAST);
    };
    const onCut = (event: ClipboardEvent) => {
      if (composing.current) {
        event.preventDefault();
        return;
      }
      const start = textarea.selectionStart ?? 0;
      const end = textarea.selectionEnd ?? 0;
      const text = textarea.value.slice(start, end);
      if (!text) return;
      event.preventDefault();
      rememberBookClip(bookId, { text });
      event.clipboardData?.setData('text/plain', text);
      noteSelection(start, end);
      textarea.setRangeText('', start, end, 'end');
      onUserEditRef.current?.();
      process('type');
      scheduleFlush();
      toast(EDITOR_CUT_TOAST);
    };
    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault();
      const incoming = event.clipboardData ? event.clipboardData.getData('text/plain') : null;
      applyPaste(incoming);
    };
    const onDragStart = (event: DragEvent) => event.preventDefault();
    const onDragOver = (event: DragEvent) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    };
    const onDrop = (event: DragEvent) => {
      event.preventDefault();
      toast('不能把文字拖進編輯器');
    };
    const onInput = (event: Event) => {
      const input = event as InputEvent;
      if (composing.current || input.isComposing) return;
      if (input.inputType === 'insertCompositionText' || input.inputType === 'deleteCompositionText') return;
      if (input.inputType === 'historyUndo') {
        trashCapture.noteHistoryUndo();
      }
      onUserEditRef.current?.();
      process();
      scheduleFlush();
      reveal.request('input');
    };
    const onPlaceCaret = () => {
      if (!composing.current) reveal.request('select');
    };
    const onViewport = () => {
      if (!composing.current) reveal.request('viewport');
    };

    textarea.addEventListener('compositionstart', onCompositionStart);
    textarea.addEventListener('compositionend', onCompositionEnd);
    textarea.addEventListener('keydown', onKeyDown);
    textarea.addEventListener('beforeinput', onBeforeInput);
    textarea.addEventListener('copy', onCopy);
    textarea.addEventListener('cut', onCut);
    textarea.addEventListener('paste', onPaste);
    textarea.addEventListener('dragstart', onDragStart);
    textarea.addEventListener('dragover', onDragOver);
    textarea.addEventListener('drop', onDrop);
    textarea.addEventListener('input', onInput);
    textarea.addEventListener('keyup', onPlaceCaret);
    textarea.addEventListener('click', onPlaceCaret);
    window.visualViewport?.addEventListener('resize', onViewport);
    window.visualViewport?.addEventListener('scroll', onViewport);

    return () => {
      reveal.cancel();
      replaceRef.current = () => false;
      insertSymbolRef.current = () => 'unavailable';
      historyStepRef.current = () => 'empty';
      resetHistoryRef.current = () => {};
      markBreakRef.current = () => {};
      if (fallbackInputRef) fallbackInputRef.current = null;
      wrapTracker.clear();
      trashCapture.clear();
      setLiveFlusher(null);
      flush(true);
      // WO-147：切章、回目錄時剛寫的字立刻寫進耐久暫存，不等停頓計時。
      // 組字中不會 commit，也就不留副本（已知限制）。
      requestStashFlushNow(
        composing.current ? undefined : { projectId: bookId, chapterId, text: textarea.value },
      );
      gate.cancel();
      setLiveReader(null);
      textarea.removeEventListener('compositionstart', onCompositionStart);
      textarea.removeEventListener('compositionend', onCompositionEnd);
      textarea.removeEventListener('keydown', onKeyDown);
      textarea.removeEventListener('beforeinput', onBeforeInput);
      textarea.removeEventListener('copy', onCopy);
      textarea.removeEventListener('cut', onCut);
      textarea.removeEventListener('paste', onPaste);
      textarea.removeEventListener('dragstart', onDragStart);
      textarea.removeEventListener('dragover', onDragOver);
      textarea.removeEventListener('drop', onDrop);
      textarea.removeEventListener('input', onInput);
      textarea.removeEventListener('keyup', onPlaceCaret);
      textarea.removeEventListener('click', onPlaceCaret);
      window.visualViewport?.removeEventListener('resize', onViewport);
      window.visualViewport?.removeEventListener('scroll', onViewport);
    };
  }, [bookId, chapterId]);

  const replaceText = (next: string, caret: number, options?: { countForToday?: boolean }) =>
    replaceRef.current(next, caret, options);
  const insertSymbol = (symbolId: string) => insertSymbolRef.current(symbolId);
  /** WO-173：正文復原／重做；canUndo／canRedo 給按鈕判斷能不能點。 */
  const stepHistory = (direction: 'undo' | 'redo') => historyStepRef.current(direction);
  const resetHistory = () => resetHistoryRef.current();
  const markHistoryBreak = () => markBreakRef.current();
  return {
    ref,
    dirty,
    replaceText,
    insertSymbol,
    stepHistory,
    resetHistory,
    markHistoryBreak,
    canUndo: historyState.canUndo,
    canRedo: historyState.canRedo,
  };
}
