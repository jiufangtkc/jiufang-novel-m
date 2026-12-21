import { describe, expect, it } from 'vitest';
import { classifyEdit, createUndoHistory, type UndoHistory } from './editorUndoHistory';

/** WO-173 第 1 輪審查返工：必修 1～4 的紀錄層行為。 */

function clock(start = 1000) {
  let t = start;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
    },
  };
}

function typeChar(history: UndoHistory, text: string, char: string) {
  const next = text + char;
  history.record(next, next.length, next.length, classifyEdit(text, next, 'type'), {
    start: text.length,
    end: text.length,
  });
  return next;
}

describe('WO-173 返工：名詞補全獨立一步（必修 3）', () => {
  it('輸入「小」後 800ms 內補全成「小明」：undo 回到「小」，redo 回到「小明」', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    typeChar(h, '', '小');
    c.advance(100);
    // 補全只新增「明」，單看差異像一般輸入；呼叫端標成 break
    expect(classifyEdit('小', '小明', 'type')).toBe('insert');
    h.record('小明', 2, 2, 'break', { start: 1, end: 1 });
    expect(h.size()).toBe(2);
    expect(h.undo()?.text).toBe('小');
    expect(h.redo()?.text).toBe('小明');
  });

  it('補全之後馬上接著打字，也不會併進補全那一步', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    typeChar(h, '', '小');
    h.record('小明', 2, 2, 'break');
    c.advance(50);
    typeChar(h, '小明', '說');
    expect(h.size()).toBe(3);
    expect(h.undo()?.text).toBe('小明');
  });
});

describe('WO-173 返工：今日字數語意（必修 2）', () => {
  it('不計入今日字數的改寫，undo 與 redo 都問得到「這一步不計」', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '一千五百字的稿');
    h.record('舊版本', 3, 3, 'break', undefined, true);
    expect(h.peekUncounted('undo')).toBe(true);
    expect(h.undo()?.text).toBe('一千五百字的稿');
    expect(h.peekUncounted('redo')).toBe(true);
    expect(h.redo()?.text).toBe('舊版本');
  });

  it('一般打字與一般程式改寫不會被當成「不計」', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    typeChar(h, '', '甲');
    h.record('甲，', 2, 2, 'break');
    expect(h.peekUncounted('undo')).toBe(false);
    h.undo();
    expect(h.peekUncounted('undo')).toBe(false);
    expect(h.peekUncounted('redo')).toBe(false);
  });

  it('不計與一般的步混著走，各自照各自的規則', () => {
    const h = createUndoHistory();
    h.bind('b/c1', 'A');
    h.record('B', 1, 1, 'break', undefined, true);
    h.record('BC', 2, 2, 'break');
    expect(h.peekUncounted('undo')).toBe(false);
    h.undo();
    expect(h.peekUncounted('undo')).toBe(true);
    h.undo();
    expect(h.peekUncounted('undo')).toBe(false);
    expect(h.peekUncounted('redo')).toBe(true);
  });
});

describe('WO-173 返工：成對符號游標（必修 4）', () => {
  it('setSelection 把這一步的游標改成最終位置，undo 再 redo 停在「」之間', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '');
    // input 記錄時游標在「」後面（2）；符號工具隨後把游標移到中間（1）
    h.record('「」', 2, 2, 'break', { start: 0, end: 0 });
    h.setSelection(1, 1);
    expect(h.undo()).toEqual({ text: '', start: 0, end: 0 });
    expect(h.redo()).toEqual({ text: '「」', start: 1, end: 1 });
  });
});

describe('WO-173 返工：刪稿暫存操作後重置（必修 1）', () => {
  it('reset 之後沒有可 undo 的步，不會再把字倒回去', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '前文後文');
    h.record('前文', 2, 2, 'break', undefined, true);
    h.reset('前文');
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.current()?.text).toBe('前文');
  });
});
