import { describe, expect, it } from 'vitest';
import {
  UNDO_MAX_STEPS,
  classifyEdit,
  createUndoHistory,
  type UndoHistory,
} from './editorUndoHistory';

/** 假時鐘：測合併窗用，不真的等。 */
function clock(start = 1000) {
  let t = start;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
    },
  };
}

/** 模擬在尾端逐字打字：記下新全文與游標。 */
function typeChar(history: UndoHistory, text: string, char: string) {
  const next = text + char;
  history.record(next, next.length, next.length, classifyEdit(text, next, 'type'), {
    start: text.length,
    end: text.length,
  });
  return next;
}

describe('WO-173 classifyEdit：判斷這一下是不是可合併的逐字輸入', () => {
  it('單字輸入、單字刪除可合併', () => {
    expect(classifyEdit('你', '你好', 'type')).toBe('insert');
    expect(classifyEdit('你好', '你', 'type')).toBe('delete');
  });

  it('輸入法送出的一小段字算輸入', () => {
    expect(classifyEdit('', '今天天氣', 'composition')).toBe('insert');
  });

  it('換行、貼上、程式改寫都是獨立一步', () => {
    expect(classifyEdit('你', '你\n', 'type')).toBe('break');
    expect(classifyEdit('你好', '你好', 'paste')).toBe('break');
    expect(classifyEdit('你', '你好嗎', 'paste')).toBe('break');
    expect(classifyEdit('你', '你好', 'program')).toBe('break');
  });

  it('一次刪較多字、一次冒出較多字（非輸入法）、選取後改寫，都獨立一步', () => {
    expect(classifyEdit('一二三四五六', '一', 'type')).toBe('break');
    expect(classifyEdit('一', '一二三四五', 'type')).toBe('break');
    expect(classifyEdit('一二三', '一四三', 'type')).toBe('break');
  });
});

describe('WO-173 復原紀錄：打字合併', () => {
  it('800ms 內連續逐字輸入合併成一步，一次復原回到打字前', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    let text = '';
    for (const ch of '今天天氣') {
      text = typeChar(h, text, ch);
      c.advance(100);
    }
    expect(h.size()).toBe(1);
    expect(h.undo()?.text).toBe('');
    expect(h.canUndo()).toBe(false);
  });

  it('停頓超過合併窗，各自一步', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    let text = typeChar(h, '', '甲');
    c.advance(900);
    text = typeChar(h, text, '乙');
    expect(h.size()).toBe(2);
    expect(h.undo()?.text).toBe('甲');
    expect(h.undo()?.text).toBe('');
    expect(text).toBe('甲乙');
  });

  it('連續逐字刪除合併；從輸入換成刪除方向就切開', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    let text = '';
    for (const ch of '甲乙丙') {
      text = typeChar(h, text, ch);
      c.advance(50);
    }
    expect(h.size()).toBe(1);
    // 從輸入切換成刪除
    for (const next of ['甲乙', '甲']) {
      h.record(next, next.length, next.length, classifyEdit(text, next, 'type'));
      text = next;
      c.advance(50);
    }
    expect(h.size()).toBe(2);
    expect(h.undo()?.text).toBe('甲乙丙');
    expect(h.undo()?.text).toBe('');
  });
});

describe('WO-173 復原紀錄：獨立步驟', () => {
  it('換行獨立一步，前後的字不跟它合併', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    let text = typeChar(h, '', '甲');
    c.advance(50);
    const withBreak = `${text}\n`;
    h.record(withBreak, withBreak.length, withBreak.length, classifyEdit(text, withBreak, 'type'));
    text = withBreak;
    c.advance(50);
    text = typeChar(h, text, '乙');
    expect(h.size()).toBe(3);
    expect(h.undo()?.text).toBe('甲\n');
    expect(h.undo()?.text).toBe('甲');
  });

  it('程式插入（break）不合併進前後的輸入', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    let text = typeChar(h, '', '甲');
    c.advance(50);
    h.record('甲，', 2, 2, 'break');
    text = '甲，';
    c.advance(50);
    text = typeChar(h, text, '乙');
    expect(text).toBe('甲，乙');
    expect(h.size()).toBe(3);
  });

  it('一次刪較多字獨立一步', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '一二三四五六');
    h.record('一', 1, 1, classifyEdit('一二三四五六', '一', 'type'), { start: 0, end: 6 });
    expect(h.undo()).toEqual({ text: '一二三四五六', start: 0, end: 6 });
  });

  it('字沒變就不記', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '甲');
    expect(h.record('甲', 1, 1, 'insert')).toBe(false);
    expect(h.canUndo()).toBe(false);
  });
});

describe('WO-173 復原紀錄：輸入法組字', () => {
  it('組字中呼叫端不記，送出後那一次才記，紀錄裡沒有半成品', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    // 組字中（ㄋㄧˇ、ㄋㄧˇㄏ…）：呼叫端不呼叫 record
    // 送出
    h.record('你好', 2, 2, classifyEdit('', '你好', 'composition'), { start: 0, end: 0 });
    expect(h.size()).toBe(1);
    expect(h.undo()?.text).toBe('');
    expect(h.redo()?.text).toBe('你好');
  });
});

describe('WO-173 復原紀錄：復原與重做還原內容與游標', () => {
  it('復原回到動手的游標，重做回到動手後的游標', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '甲乙丙');
    // 游標在 1，插入「X」
    h.record('甲X乙丙', 2, 2, 'break', { start: 1, end: 1 });
    const back = h.undo();
    expect(back).toEqual({ text: '甲乙丙', start: 1, end: 1 });
    const again = h.redo();
    expect(again).toEqual({ text: '甲X乙丙', start: 2, end: 2 });
  });

  it('選取範圍也會還原', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '甲乙丙丁');
    h.record('甲丁', 1, 1, 'break', { start: 1, end: 3 });
    expect(h.undo()).toEqual({ text: '甲乙丙丁', start: 1, end: 3 });
  });

  it('復原後再輸入，重做的路就清掉；沒有可走的步回 null', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '');
    h.record('甲', 1, 1, 'break');
    h.undo();
    expect(h.canRedo()).toBe(true);
    h.record('乙', 1, 1, 'break');
    expect(h.canRedo()).toBe(false);
    expect(h.redo()).toBeNull();
    h.undo();
    expect(h.undo()).toBeNull();
  });

  it('復原之後的第一下輸入另起一步，不併回復原前的那步', () => {
    const c = clock();
    const h = createUndoHistory({ now: c.now });
    h.bind('b/c1', '');
    let text = typeChar(h, '', '甲');
    c.advance(10);
    text = typeChar(h, text, '乙');
    h.undo();
    c.advance(10);
    text = typeChar(h, '', '丙');
    expect(text).toBe('丙');
    expect(h.size()).toBe(1);
    expect(h.undo()?.text).toBe('');
  });
});

describe('WO-173 復原紀錄：切章隔離與重置', () => {
  it('換節點就重新開始，別章的字不會被復原進來', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '');
    h.record('第一章的字', 5, 5, 'break');
    expect(h.canUndo()).toBe(true);
    h.bind('b/c2', '第二章的字');
    expect(h.canUndo()).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.current()?.text).toBe('第二章的字');
  });

  it('換書（同章 ID 不同書）也是不同節點', () => {
    const h = createUndoHistory();
    h.bind('bookA/c1', '甲');
    h.record('甲乙', 2, 2, 'break');
    h.bind('bookB/c1', '丙');
    expect(h.canUndo()).toBe(false);
  });

  it('同一個節點重複綁定不清掉紀錄', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '');
    h.record('甲', 1, 1, 'break');
    h.bind('b/c1', '甲');
    expect(h.canUndo()).toBe(true);
  });

  it('reset 從目前這份字重新開始（外部開新稿）', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '');
    h.record('甲', 1, 1, 'break');
    h.reset('全新的稿');
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(h.current()?.text).toBe('全新的稿');
  });
});

describe('WO-173 復原紀錄：堆疊上限', () => {
  it('預設最多 100 步，超過就丟掉最舊的', () => {
    const h = createUndoHistory();
    h.bind('b/c1', '');
    for (let i = 1; i <= UNDO_MAX_STEPS + 20; i += 1) {
      h.record(`${i}`, `${i}`.length, `${i}`.length, 'break');
    }
    expect(h.size()).toBe(UNDO_MAX_STEPS);
    let steps = 0;
    let last = null;
    for (let e = h.undo(); e; e = h.undo()) {
      steps += 1;
      last = e;
    }
    expect(steps).toBe(UNDO_MAX_STEPS);
    // 最舊的幾步已被丟掉：最遠只能回到「20」，回不到最初的空字串
    expect(last?.text).toBe('20');
  });

  it('可自訂上限', () => {
    const h = createUndoHistory({ max: 3 });
    h.bind('b/c1', '');
    for (let i = 1; i <= 10; i += 1) h.record(`${i}`, 1, 1, 'break');
    expect(h.size()).toBe(3);
  });
});
