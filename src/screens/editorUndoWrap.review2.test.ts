import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createWrapTracker } from '../editor/symbolWrap';
import { createTrashCaptureTracker } from '../editor/trashCapture';
import { classifyEdit, createUndoHistory } from './editorUndoHistory';

/**
 * WO-173 第 2 輪審查返工：redo 要保留原操作的刪稿收集語意。
 * 這裡用同樣的三個純邏輯模組（紀錄、包選取追蹤器、刪稿收集追蹤器），照 useWritingSurface 的順序重演，
 * 驗證「包選取」與「真的大段刪除」在 undo／redo 之後各自走對。
 */

const LONG = `【範例】${'這是一段用來測試的對話。'.repeat(12)}`;
const WRAPPED = `「${LONG}」`;
const LEFT = '「';
const RIGHT = '」';

/** 重演 useWritingSurface 的 undo／redo 步驟對 wrapTracker 與 trashCapture 的呼叫。 */
function stepLikeHook(
  direction: 'undo' | 'redo',
  ctx: {
    history: ReturnType<typeof createUndoHistory>;
    wraps: ReturnType<typeof createWrapTracker>;
    trash: ReturnType<typeof createTrashCaptureTracker>;
    value: string;
  },
) {
  const stepWrap = ctx.history.peekWrap(direction);
  const textBefore = ctx.value;
  const entry = direction === 'undo' ? ctx.history.undo() : ctx.history.redo();
  if (!entry) throw new Error('沒有可走的步');
  if (stepWrap) {
    const wrapped = direction === 'undo' ? textBefore : entry.text;
    const unwrapped = direction === 'undo' ? entry.text : textBefore;
    ctx.wraps.remember({ beforeText: unwrapped, afterText: wrapped, left: stepWrap.left, right: stepWrap.right });
  }
  const wrap = ctx.wraps.resolve(textBefore, entry.text);
  if (direction === 'undo') {
    ctx.trash.noteHistoryUndo();
    ctx.trash.suppressNextCapture();
  }
  if (wrap) ctx.trash.suppressNextCapture();
  const outcome = ctx.trash.handleEdit({
    chapterId: 'c1',
    before: textBefore,
    after: entry.text,
    source: 'type',
    nowMs: 1000,
  });
  ctx.trash.releaseSuppress();
  return { entry, wrap, outcome };
}

describe('WO-173 第 2 輪：包選取的標記記在紀錄的那一步上', () => {
  it('record 帶 wrap，undo／redo 之前問得到；一般步問不到', () => {
    const h = createUndoHistory();
    h.bind('b/c1', LONG);
    h.record(WRAPPED, 1, 1, 'break', undefined, false, { left: LEFT, right: RIGHT });
    h.record(`${WRAPPED}繼續`, WRAPPED.length + 2, WRAPPED.length + 2, 'break');
    expect(h.peekWrap('undo')).toBeNull();
    h.undo();
    expect(h.peekWrap('undo')).toEqual({ left: LEFT, right: RIGHT });
    expect(h.peekWrap('redo')).toBeNull();
    h.undo();
    expect(h.peekWrap('redo')).toEqual({ left: LEFT, right: RIGHT });
  });

  it('wrapTracker.remember 之後，包選取與它的逆操作都被辨識（不靠被清掉的舊記憶）', () => {
    const wraps = createWrapTracker();
    wraps.remember({ beforeText: LONG, afterText: WRAPPED, left: LEFT, right: RIGHT });
    expect(wraps.resolve(LONG, WRAPPED)?.kind).toBe('apply');
    expect(wraps.resolve(WRAPPED, LONG)?.kind).toBe('revert');
    expect(wraps.resolve(LONG, `${LONG}別的`)).toBeNull();
  });
});

describe('WO-173 第 2 輪：包長段落、繼續打字、連續 undo、再 redo，不會誤收進刪稿暫存', () => {
  it('redo 包選取那一步：辨識成包選取、不收集；整段字仍在正文', () => {
    const history = createUndoHistory();
    const wraps = createWrapTracker();
    const trash = createTrashCaptureTracker();
    history.bind('b/c1', LONG);

    // 包選取（symbolInsert 先 begin，input 時 resolve 成 apply，紀錄這一步標記 wrap）
    wraps.begin({ beforeText: LONG, afterText: WRAPPED, left: LEFT, right: RIGHT });
    expect(wraps.resolve(LONG, WRAPPED)?.kind).toBe('apply');
    history.record(WRAPPED, 1, 1, 'break', { start: 0, end: LONG.length }, false, { left: LEFT, right: RIGHT });

    // 繼續打字：wrapTracker 的記憶被清掉
    const typed = `${WRAPPED}繼續`;
    expect(wraps.resolve(WRAPPED, typed)).toBeNull();
    history.record(typed, typed.length, typed.length, classifyEdit(WRAPPED, typed, 'type'));
    expect(wraps.peek().last).toBeNull();

    let value = typed;
    const first = stepLikeHook('undo', { history, wraps, trash, value });
    value = first.entry.text;
    expect(value).toBe(WRAPPED);
    const second = stepLikeHook('undo', { history, wraps, trash, value });
    value = second.entry.text;
    expect(value).toBe(LONG);
    expect(second.wrap?.kind).toBe('revert');
    expect(second.outcome.kind).toBe('none');

    const redone = stepLikeHook('redo', { history, wraps, trash, value });
    expect(redone.entry.text).toBe(WRAPPED);
    expect(redone.wrap?.kind).toBe('apply');
    expect(redone.outcome.kind, '包選取不能被當成大段刪除收進刪稿暫存').toBe('none');
    value = redone.entry.text;

    // 再 undo、再 redo，結果相同
    const again = stepLikeHook('undo', { history, wraps, trash, value });
    expect(again.outcome.kind).toBe('none');
    const againRedo = stepLikeHook('redo', { history, wraps, trash, value: again.entry.text });
    expect(againRedo.wrap?.kind).toBe('apply');
    expect(againRedo.outcome.kind).toBe('none');
  });
});

describe('WO-173 第 2 輪：真的大段刪除，undo 之後再 redo 仍會收進刪稿暫存', () => {
  it('刪掉長段落 → 收進暫存；undo 撤回暫存；redo 再收一次', () => {
    const history = createUndoHistory();
    const wraps = createWrapTracker();
    const trash = createTrashCaptureTracker();
    history.bind('b/c1', LONG);

    // 選取全部再刪除：beforeinput 先記選取，input 時處理
    trash.noteSelection(0, LONG.length, LONG.length);
    const deleted = trash.handleEdit({ chapterId: 'c1', before: LONG, after: '', source: 'type', nowMs: 1000 });
    expect(deleted.kind).toBe('capture');
    if (deleted.kind === 'capture') trash.rememberAutoTrash('item-1', 'c1', deleted.payload);
    history.record('', 0, 0, classifyEdit(LONG, '', 'type'), { start: 0, end: LONG.length });

    const undone = stepLikeHook('undo', { history, wraps, trash, value: '' });
    expect(undone.entry.text).toBe(LONG);
    expect(undone.outcome, '15 秒內精確回到刪除前：撤回剛收的暫存項目').toEqual({ kind: 'undo', itemId: 'item-1' });

    const redone = stepLikeHook('redo', { history, wraps, trash, value: LONG });
    // 這一步不是包選取，所以不抑制：真的刪除要再收進暫存
    expect(redone.wrap).toBeNull();
    expect(redone.entry.text).toBe('');
    expect(redone.outcome.kind, 'redo 的大段刪除要重新收進刪稿暫存').toBe('capture');
    if (redone.outcome.kind === 'capture') expect(redone.outcome.payload.deletedText).toBe(LONG);
  });
});

describe('WO-173 第 2 輪：接線守衛', () => {
  const surface = readFileSync(new URL('../editor/useWritingSurface.ts', import.meta.url), 'utf8');

  it('包選取記在紀錄上，undo／redo 之前把記憶補回 wrapTracker', () => {
    expect(surface).toContain("wrap?.kind === 'apply' ? wrapSymbolsOf(wrapTracker.peek().last)");
    const start = surface.indexOf('historyStepRef.current = (direction)');
    const block = surface.slice(start, start + 2600);
    expect(block).toContain('history.peekWrap(direction)');
    expect(block).toContain('wrapTracker.remember(');
    expect(block.indexOf('wrapTracker.remember(')).toBeLessThan(block.indexOf("process('type')"));
  });

  it('redo 仍不無條件抑制刪稿收集（真的大段刪除要重新收進暫存）', () => {
    const start = surface.indexOf("if (direction === 'undo') {");
    expect(surface.slice(start - 120, start)).not.toContain('suppressNextCapture');
  });
});
