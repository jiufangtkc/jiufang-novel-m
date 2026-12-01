import { describe, expect, it, vi } from 'vitest';
import { DEMO_CARDS, DEMO_CATEGORIES_META_RAW, DEMO_CATEGORY_ORDER_RAW } from '../data/demoCards';
import { resolveVisibleCategories } from '../domain/cardCategories';
import { buildTermAutocompleteIndex, matchTermAtSelection } from '../domain/termAutocomplete';
import {
  bindTermAutocompleteTextarea,
  createTermAutocompleteStore,
  type AutocompleteTextareaLike,
} from './termAutocompleteStore';
import { applyTermCompletion, type TermInsertDeps, type TermInsertTarget } from './termInsert';

interface FakeInsertTarget extends TermInsertTarget {
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  readOnly: boolean;
  disabled: boolean;
  focusCalls: number;
}

function makeTarget(value: string, start: number, end = start): FakeInsertTarget {
  const t: FakeInsertTarget = {
    value,
    selectionStart: start,
    selectionEnd: end,
    readOnly: false,
    disabled: false,
    focusCalls: 0,
    focus() {
      t.focusCalls += 1;
    },
    setRangeText(text, s, e) {
      t.value = t.value.slice(0, s) + text + t.value.slice(e);
      t.selectionStart = t.selectionEnd = s + text.length;
    },
    setSelectionRange(s, e) {
      t.selectionStart = s;
      t.selectionEnd = e;
    },
  };
  return t;
}

class FakeTextarea extends EventTarget implements AutocompleteTextareaLike {
  value = '';
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
}

describe('WO-146 applyTermCompletion：點候選替換與復原、後備路徑、組字保護', () => {
  it('主路徑走 execCommand("insertText")，可單步復原且游標停在名稱後（含 10 萬字正文）', () => {
    const prefix100k = '【範例】長章前文。'.repeat(11_200);
    expect(prefix100k.length).toBeGreaterThan(100_000);
    const initialValue = `${prefix100k}她喊了沈雨一聲`;
    const caret = prefix100k.length + '她喊了沈雨'.length;
    const target = makeTarget(initialValue, caret);

    const undoStack: Array<{ value: string; start: number; end: number }> = [];
    const fallbackSpy = vi.fn();

    const deps: TermInsertDeps = {
      target,
      isComposing: () => false,
      isFocused: () => true,
      execInsert: (text) => {
        const s = target.selectionStart ?? 0;
        const e = target.selectionEnd ?? s;
        undoStack.push({ value: target.value, start: s, end: e });
        target.setRangeText(text, s, e, 'end');
        return true;
      },
      onFallbackInput: fallbackSpy,
    };

    const result = applyTermCompletion(
      { title: '沈雨晴', matchedLength: 2, matchedPrefix: '沈雨' },
      deps,
    );
    expect(result).toBe('inserted');
    expect(fallbackSpy).not.toHaveBeenCalled();
    expect(target.value.slice(prefix100k.length)).toBe('她喊了沈雨晴一聲');
    expect(target.selectionStart).toBe(prefix100k.length + '她喊了沈雨晴'.length);
    expect(target.selectionEnd).toBe(target.selectionStart);

    // 模擬瀏覽器原生按一次復原（回到「沈雨」）
    const prev = undoStack.pop()!;
    target.value = prev.value;
    target.setSelectionRange(prev.start, prev.end);
    expect(target.value.slice(prefix100k.length)).toBe('她喊了沈雨一聲');
  });

  it('後備路徑（無 execCommand 或回傳 false）改用 setRangeText 並呼叫 onFallbackInput', () => {
    const target = makeTarget('他看著陸明', 5);
    const fallbackSpy = vi.fn();
    const res = applyTermCompletion(
      { title: '陸明遠', matchedLength: 2, matchedPrefix: '陸明' },
      {
        target,
        isComposing: () => false,
        isFocused: () => false,
        execInsert: () => false,
        onFallbackInput: fallbackSpy,
      },
    );
    expect(res).toBe('inserted');
    expect(target.focusCalls).toBe(1);
    expect(target.value).toBe('他看著陸明遠');
    expect([target.selectionStart, target.selectionEnd]).toEqual([6, 6]);
    expect(fallbackSpy).toHaveBeenCalledWith({ start: 3, end: 5 });
  });

  it('組字中不替換、唯讀不替換、前綴已過期不誤替換', () => {
    const composingTarget = makeTarget('沈雨', 2);
    expect(
      applyTermCompletion(
        { title: '沈雨晴', matchedLength: 2, matchedPrefix: '沈雨' },
        {
          target: composingTarget,
          isComposing: () => true,
          isFocused: () => true,
          onFallbackInput: vi.fn(),
        },
      ),
    ).toBe('composing');
    expect(composingTarget.value).toBe('沈雨');

    const roTarget = makeTarget('沈雨', 2);
    roTarget.readOnly = true;
    expect(
      applyTermCompletion(
        { title: '沈雨晴', matchedLength: 2, matchedPrefix: '沈雨' },
        {
          target: roTarget,
          isComposing: () => false,
          isFocused: () => true,
          onFallbackInput: vi.fn(),
        },
      ),
    ).toBe('unavailable');

    const staleTarget = makeTarget('沈某', 2);
    expect(
      applyTermCompletion(
        { title: '沈雨晴', matchedLength: 2, matchedPrefix: '沈雨' },
        {
          target: staleTarget,
          isComposing: () => false,
          isFocused: () => true,
          onFallbackInput: vi.fn(),
        },
      ),
    ).toBe('stale');
  });
});

describe('WO-146 bindTermAutocompleteTextarea：組字封鎖、rAF 合併、停用、不攔截 Enter／Tab', () => {
  const categories = resolveVisibleCategories({
    categoryOrder: DEMO_CATEGORY_ORDER_RAW,
    categoriesMeta: DEMO_CATEGORIES_META_RAW,
    cards: DEMO_CARDS,
  });
  const index = buildTermAutocompleteIndex(DEMO_CARDS, categories);

  function setupBinder(initialDisabled = false) {
    const textarea = new FakeTextarea();
    const doc = Object.assign(new EventTarget(), {
      activeElement: textarea as unknown as Element,
    }) as unknown as Document;
    const store = createTermAutocompleteStore();
    const frames = new Map<number, () => void>();
    let nextFrameId = 1;
    let disabled = initialDisabled;
    const matcherSpy = vi.fn(matchTermAtSelection);

    const controller = bindTermAutocompleteTextarea({
      textarea,
      doc,
      store,
      getIndex: () => index,
      isComposing: () => false,
      isDisabled: () => disabled,
      matcher: matcherSpy,
      requestFrame: (cb) => {
        const id = nextFrameId++;
        frames.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        frames.delete(id);
      },
      scheduleMicrotask: (cb) => cb(),
    });

    const flushFrame = () => {
      const pending = [...frames.entries()];
      frames.clear();
      for (const [, cb] of pending) cb();
    };

    return {
      textarea,
      doc,
      store,
      controller,
      matcherSpy,
      flushFrame,
      setDisabled: (v: boolean) => {
        disabled = v;
        controller.syncDisabled(v);
      },
    };
  }

  it('組字中完全不比對、不顯示；compositionend 後才出現提示', () => {
    const h = setupBinder();
    h.flushFrame();
    h.matcherSpy.mockClear();

    h.textarea.dispatchEvent(new Event('compositionstart'));
    h.textarea.value = '沈雨';
    h.textarea.selectionStart = h.textarea.selectionEnd = 2;
    const compInput = new Event('input');
    Object.defineProperty(compInput, 'isComposing', { value: true });
    h.textarea.dispatchEvent(compInput);
    h.textarea.dispatchEvent(new Event('keyup'));
    h.doc.dispatchEvent(new Event('selectionchange'));
    h.flushFrame();

    expect(h.matcherSpy).not.toHaveBeenCalled();
    expect(h.store.getSnapshot().kind).toBe('none');

    h.textarea.dispatchEvent(new Event('compositionend'));
    h.flushFrame();
    expect(h.matcherSpy).toHaveBeenCalledTimes(1);
    expect(h.store.getSnapshot().kind).toBe('complete');
    h.controller.dispose();
  });

  it('同一影格多次輸入合併成一次 rAF 比對；候選不變不重複通知訂閱者', () => {
    const h = setupBinder();
    h.flushFrame();
    h.matcherSpy.mockClear();

    h.textarea.value = '沈';
    h.textarea.selectionStart = h.textarea.selectionEnd = 1;
    h.textarea.dispatchEvent(new Event('input'));

    h.textarea.value = '沈雨';
    h.textarea.selectionStart = h.textarea.selectionEnd = 2;
    h.textarea.dispatchEvent(new Event('input'));
    h.textarea.dispatchEvent(new Event('keyup'));

    // 同一影格內還未執行前不呼叫 matcher，flush 後只跑 1 次
    expect(h.matcherSpy).not.toHaveBeenCalled();
    h.flushFrame();
    expect(h.matcherSpy).toHaveBeenCalledTimes(1);
    expect(h.store.getSnapshot().kind).toBe('complete');

    const notifyBefore = h.store.getNotifyCount();
    // 移動到同樣仍對到「沈雨晴」的位置（或重觸發同結果）不重複通知
    h.textarea.dispatchEvent(new Event('click'));
    h.flushFrame();
    expect(h.store.getNotifyCount()).toBe(notifyBefore);
    h.controller.dispose();
  });

  it('停用（卡片編輯中／搜尋標示模式）立即清除並停止比對', () => {
    const h = setupBinder();
    h.textarea.value = '沈雨';
    h.textarea.selectionStart = h.textarea.selectionEnd = 2;
    h.textarea.dispatchEvent(new Event('input'));
    h.flushFrame();
    expect(h.store.getSnapshot().kind).toBe('complete');

    h.matcherSpy.mockClear();
    h.setDisabled(true);
    expect(h.store.getSnapshot().kind).toBe('none');
    h.textarea.dispatchEvent(new Event('input'));
    h.flushFrame();
    expect(h.matcherSpy).not.toHaveBeenCalled();
    h.controller.dispose();
  });

  it('不監聽或攔截 Enter／Tab keydown 事件', () => {
    const h = setupBinder();
    h.textarea.value = '沈雨';
    h.textarea.selectionStart = h.textarea.selectionEnd = 2;
    h.textarea.dispatchEvent(new Event('input'));
    h.flushFrame();

    const enter = new Event('keydown', { cancelable: true });
    Object.defineProperty(enter, 'key', { value: 'Enter' });
    h.textarea.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);

    const tab = new Event('keydown', { cancelable: true });
    Object.defineProperty(tab, 'key', { value: 'Tab' });
    h.textarea.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    h.controller.dispose();
  });
});
