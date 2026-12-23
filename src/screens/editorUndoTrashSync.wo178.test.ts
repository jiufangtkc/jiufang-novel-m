import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createTrashCaptureTracker, TRASH_UNDO_WINDOW_MS, type TrashCapturePayload } from '../editor/trashCapture';
import { createTrashUndoSync } from '../editor/trashUndoSync';
import { extractDeletedRange, extractTrashAnchor, TRASH_AUTO_MIN_WORDS } from '../domain/trash';
import { countWords } from '../domain/wordCount';
import { classifyEdit, createUndoHistory } from './editorUndoHistory';

/**
 * WO-178（D05-01）：正文復原要同步撤回刪稿暫存與今日字數排除。
 * 以下用三個與 useWritingSurface 共用的真實純邏輯模組（復原紀錄、刪稿收集追蹤器、trashUndoSync 同步器）與真實字數計算，
 * 加上簡化的暫存清單與「今日字數」存檔模型，照 process／historyStepRef／replaceRef 的順序重演；
 * 最後用原始碼守衛確認 hook 真的照這個順序接線。
 */

const LONG = `【範例】${'這是一段用來測試的對話。'.repeat(12)}`;

function createSim(initial: string) {
  const history = createUndoHistory({ now: () => 0 });
  const tracker = createTrashCaptureTracker();
  history.bind('b/c1', initial);
  let nextId = 1;
  let applying = false;
  const sim = {
    value: initial,
    clock: 1000,
    /** 刪稿暫存清單：id → 內容 */
    items: new Map<string, TrashCapturePayload>(),
    /** 對應 pendingUncountedDelta */
    pending: 0,
    /** 已存檔的正文與今日字數（對應 commit-text：今日 += 字數差 − excludedWordDelta） */
    committed: initial,
    today: 0,
    history,
    tracker,
    sync: null as unknown as ReturnType<typeof createTrashUndoSync>,
    flush() {
      sim.today += countWords(sim.value) - countWords(sim.committed) - sim.pending;
      sim.pending = 0;
      sim.committed = sim.value;
    },
    /** 對應 replaceRef（countForToday:false）：先把已累積的存起來，再整段換掉並以不計入今日字數存檔 */
    replaceUncounted(next: string) {
      sim.flush();
      sim.value = next;
      tracker.clear();
      history.record(next, next.length, next.length, 'break', undefined, true);
      sim.pending = 0;
      sim.committed = next;
    },
    /** 對應 EditorPane 放回暫存：整段換掉、移除項目、這一章的復原紀錄重新開始 */
    putBack(itemId: string) {
      const item = sim.items.get(itemId);
      if (!item) throw new Error('暫存裡沒有這筆');
      const at = Math.min(item.charOffset, sim.value.length);
      sim.replaceUncounted(sim.value.slice(0, at) + item.deletedText + sim.value.slice(at));
      sim.items.delete(itemId);
      history.reset(sim.value);
    },
    /** 對應 process() */
    process(next: string, source: 'type' | 'paste' = 'type') {
      const before = sim.value;
      const prev = tracker.getLastAutoTrash();
      const outcome = tracker.handleEdit({ chapterId: 'c1', before, after: next, source, nowMs: sim.clock });
      sim.value = next;
      if (!applying) history.record(next, next.length, next.length, classifyEdit(before, next, source));
      if (outcome.kind === 'undo') {
        sim.sync.legacyUndone(outcome.itemId, prev);
      } else if (outcome.kind === 'capture') {
        const id = sim.capture(outcome.payload);
        if (id) sim.sync.captured(next, id, outcome.payload);
      }
    },
    capture(payload: TrashCapturePayload): string {
      const id = `item-${nextId++}`;
      sim.items.set(id, payload);
      return id;
    },
    /** 選取一段後刪除（或貼上取代）；跟 hook 一樣先 noteSelection 再 process */
    replaceRange(start: number, end: number, text: string, source: 'type' | 'paste' = 'type') {
      tracker.noteSelection(start, end, sim.value.length);
      sim.process(sim.value.slice(0, start) + text + sim.value.slice(end), source);
    },
    deleteRange(start: number, end: number) {
      sim.replaceRange(start, end, '');
    },
    type(text: string) {
      sim.clock += 100;
      sim.replaceRange(sim.value.length, sim.value.length, text);
    },
    /** 對應 historyStepRef.current（含復原／重做後重建暫存） */
    step(direction: 'undo' | 'redo') {
      const departing = sim.sync.departing(direction);
      const entry = direction === 'undo' ? history.undo() : history.redo();
      if (!entry) throw new Error('沒有可走的步');
      applying = true;
      sim.sync.retract(departing);
      const recreate = sim.sync.needsRecreate();
      if (direction === 'undo') {
        tracker.noteHistoryUndo();
        tracker.suppressNextCapture();
      } else if (recreate) {
        tracker.suppressNextCapture();
      }
      try {
        sim.process(entry.text);
      } finally {
        tracker.releaseSuppress();
        applying = false;
      }
      if (recreate) sim.sync.recreate(entry.text);
    },
    /** 舊路徑：原生復原（或行動鍵盤補底）把字直接改回刪前，不經過編輯器復原鈕 */
    nativeUndoTo(text: string) {
      tracker.noteHistoryUndo();
      sim.process(text);
    },
  };
  sim.sync = createTrashUndoSync({
    history,
    tracker,
    chapterId: 'c1',
    capture: (payload) => sim.capture(payload),
    remove: (itemId) => {
      sim.items.delete(itemId);
    },
    addExcluded: (delta) => {
      sim.pending += delta;
    },
    now: () => sim.clock,
  });
  return sim;
}

describe('WO-178：正文復原要同步撤回刪稿暫存', () => {
  it('刪長段 → 繼續打字 → 連按復原：正文救回、暫存撤回、字數排除歸零', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    expect(s.items.size).toBe(1);
    expect(s.pending).toBeLessThan(0);

    s.type('新');
    s.type('的');
    s.step('undo'); // 連續輸入合併成一步，先回到刪光的狀態
    expect(s.value).toBe('');
    expect(s.items.size, '還沒回到刪除之前，暫存仍在').toBe(1);
    s.step('undo');
    expect(s.value).toBe(LONG);
    expect(s.items.size, '暫存要同步撤回').toBe(0);
    expect(s.pending, '字數排除要抵銷，不重複也不漏').toBe(0);
    s.flush();
    expect(s.today).toBe(0);
  });

  it('超過 15 秒且等待期間已存檔（排除量已寫進今日字數）才復原：暫存撤回、今日字數歸零', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    s.flush(); // 停筆存檔：pendingUncountedDelta 已被消耗並寫進今日字數
    expect(s.pending).toBe(0);
    expect(s.today, '刪稿進暫存的字不扣今日字數').toBe(0);

    s.clock += TRASH_UNDO_WINDOW_MS + 45_000;
    s.step('undo');
    expect(s.value).toBe(LONG);
    expect(s.items.size, '舊路徑早已失效，靠復原紀錄綁定撤回').toBe(0);
    s.flush();
    expect(s.pending).toBe(0);
    expect(s.today, '救回的字也不算今日新寫').toBe(0);
  });

  it('刪長段 → 復原 → 重做 → 再復原：全程一致、不殘留重複項目', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    const afterDelete = s.pending;
    const first = [...s.items.values()][0];

    s.step('undo');
    expect(s.items.size).toBe(0);
    expect(s.pending).toBe(0);

    s.clock += 60_000;
    s.step('redo');
    expect(s.value).toBe('');
    expect(s.items.size, '重做要重新收進暫存，且只有一筆').toBe(1);
    expect(s.pending).toBe(afterDelete);
    const [redoneId, redone] = [...s.items.entries()][0];
    expect(redoneId).not.toBe('item-1');
    expect(redone.deletedText).toBe(first.deletedText);
    expect(s.history.current()?.trash?.itemId, '紀錄上綁的是新的識別碼').toBe(redoneId);

    s.step('undo');
    expect(s.value).toBe(LONG);
    expect(s.items.size).toBe(0);
    expect(s.pending).toBe(0);
    s.flush();
    expect(s.today).toBe(0);
  });
});

describe('WO-178 必修 1：重做用原本的刪除快照重建，不靠前後文 diff', () => {
  const head = `前文。${'甲'.repeat(70)}`;
  const tail = `${'乙'.repeat(70)}後文。`;
  const original = `${head}舊的一句${tail}`;
  const revised = `${head}新的一句${tail}`;
  const doc = `開頭段落。\n${original}\n結尾段落。`;
  const start = doc.indexOf(original);
  const end = start + original.length;

  it('前提：用選取範圍會收進暫存，但單靠前後文 diff 的刪除量不到 100 字門檻', () => {
    expect(countWords(original)).toBeGreaterThanOrEqual(TRASH_AUTO_MIN_WORDS);
    const next = doc.slice(0, start) + revised + doc.slice(end);
    const diff = extractDeletedRange(doc, next, null);
    const diffWords = extractTrashAnchor(doc, diff.start, diff.end).wordCount;
    expect(diffWords, '若重做靠 diff 推算就會漏收').toBeLessThan(TRASH_AUTO_MIN_WORDS);
  });

  it('選取超過 100 字貼上相近修訂版 → 復原 → 重做 → 再復原：暫存內容、識別碼、今日字數都一致', () => {
    const s = createSim(doc);
    s.replaceRange(start, end, revised, 'paste');
    expect(s.items.size, '原操作依選取範圍收進暫存').toBe(1);
    const [firstId, first] = [...s.items.entries()][0];
    expect(first.deletedText).toBe(original);
    const pendingAfterPaste = s.pending;
    s.flush();
    const todayAfterPaste = s.today;

    s.step('undo');
    expect(s.value).toBe(doc);
    expect(s.items.size).toBe(0);
    expect(s.pending, '已存檔過，復原補上相反的排除量').toBe(-pendingAfterPaste);

    s.clock += 60_000;
    s.step('redo');
    expect(s.value).toBe(doc.slice(0, start) + revised + doc.slice(end));
    expect(s.items.size, '重做不漏收').toBe(1);
    const [newId, again] = [...s.items.entries()][0];
    expect(newId).not.toBe(firstId);
    expect(again.deletedText).toBe(original);
    expect(again.wordCount).toBe(first.wordCount);
    expect(again.beforeAnchor).toBe(first.beforeAnchor);
    expect(again.afterAnchor).toBe(first.afterAnchor);
    expect(again.charOffset).toBe(first.charOffset);
    expect(again.deletionWordDelta).toBe(first.deletionWordDelta);
    expect(s.history.current()?.trash?.itemId).toBe(newId);
    s.flush();
    expect(s.today, '重做後今日字數與原操作後一致').toBe(todayAfterPaste);

    s.step('undo');
    expect(s.value).toBe(doc);
    expect(s.items.size, '再復原仍能撤回').toBe(0);
    s.flush();
    expect(s.pending).toBe(0);
    expect(s.today, '來回一圈今日字數歸零').toBe(0);
  });
});

describe('WO-178 必修 2：舊撤回路徑與編輯器復原交錯，同一筆只撤回／抵銷一次', () => {
  it('舊路徑先撤回（原生復原，15 秒內）→ 再按編輯器復原、重做：不重複抵銷', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    const delta = s.pending;
    expect(delta).toBeLessThan(0);

    s.nativeUndoTo(LONG); // 舊路徑：撤回暫存並抵銷字數
    expect(s.items.size).toBe(0);
    expect(s.pending).toBe(0);
    expect(s.history.current()?.trash, '最新一步（救回的字）沒有綁定').toBeUndefined();

    // 編輯器復原：走到「刪光」那一步。綁定已被舊路徑解除，不可再抵銷；回到刪光的狀態字也確實不在，
    // 暫存要補回來才對得上，字數排除也要重新套用一次（剛好一次）。
    s.step('undo');
    expect(s.value).toBe('');
    expect(s.items.size).toBe(1);
    expect(s.pending).toBe(delta);

    s.step('undo');
    expect(s.value).toBe(LONG);
    expect(s.items.size, '最多撤回一次').toBe(0);
    expect(s.pending, '最多抵銷一次').toBe(0);
    s.flush();
    expect(s.today).toBe(0);
  });

  it('刪除 120 字 → 原生復原 → 編輯器復原補回暫存 → 存檔並超過 15 秒 → 編輯器重做：同步撤回、字數不重複抵銷', () => {
    const doc = '字'.repeat(120);
    const s = createSim(doc);
    s.deleteRange(0, doc.length);
    expect(s.items.size).toBe(1);

    s.nativeUndoTo(doc); // 15 秒內原生復原：撤回暫存
    expect(s.items.size).toBe(0);
    expect(s.pending).toBe(0);

    s.step('undo'); // 編輯器復原：回到刪光狀態，暫存重新建立
    expect(s.value).toBe('');
    expect(s.items.size).toBe(1);
    s.flush(); // 存檔：今日字數 −120 + 120（排除量）→ 0
    expect(s.today).toBe(0);

    s.clock += TRASH_UNDO_WINDOW_MS + 5_000; // 停筆超過 15 秒

    s.step('redo'); // 重做救回正文：暫存必須同步撤回
    expect(s.value).toBe(doc);
    expect(s.items.size, '刪稿暫存筆數歸零').toBe(0);
    s.flush();
    expect(s.today, '救回的舊文字不計入今日新寫字數').toBe(0);
    expect(s.pending).toBe(0);

    // 再來回一圈也不重複抵銷
    s.step('undo');
    expect(s.items.size).toBe(1);
    s.step('redo');
    expect(s.items.size).toBe(0);
    s.flush();
    expect(s.today).toBe(0);
    expect(s.pending).toBe(0);
  });

  it('編輯器復原後立刻重做，再用舊路徑撤回：之後的編輯器復原不再抵銷', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    s.step('undo');
    s.step('redo');
    expect(s.items.size).toBe(1);
    const delta = s.pending;

    s.nativeUndoTo(LONG);
    expect(s.items.size).toBe(0);
    expect(s.pending).toBe(0);
    expect(s.history.current()?.trash).toBeUndefined();
    s.step('undo'); // 回到刪光的狀態，補回暫存並套用排除
    expect(s.pending).toBe(delta);
    s.step('undo');
    expect(s.pending).toBe(0);
    expect(s.items.size).toBe(0);
    s.flush();
    expect(s.today).toBe(0);
  });

  it('編輯器復原撤回後，追蹤器不再記得那一筆，舊路徑無從重複撤回', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    expect(s.tracker.getLastAutoTrash()).not.toBeNull();
    s.step('undo');
    expect(s.tracker.getLastAutoTrash()).toBeNull();
  });
});

describe('WO-178 必修 3：手動放回與手動刪除暫存後再復原', () => {
  it('手動放回暫存：正文實際改動、復原紀錄重新開始，沒有東西可復原、今日字數不變', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    s.flush();
    const [id] = [...s.items.keys()];

    s.putBack(id);
    expect(s.value).toBe(LONG);
    expect(s.items.size).toBe(0);
    expect(s.history.canUndo(), '放回後這一章的復原紀錄重新開始').toBe(false);
    expect(s.history.current()?.trash).toBeUndefined();
    expect(s.today, '放回不計今日字數、先前刪除也沒扣').toBe(0);
    expect(s.pending).toBe(0);
  });

  it('放回暫存後再接著輸入、復原：只復原輸入，不會誤撤回暫存或錯算字數', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    s.flush();
    s.putBack([...s.items.keys()][0]);
    s.type('新');
    s.step('undo');
    expect(s.value).toBe(LONG);
    expect(s.items.size).toBe(0);
    expect(s.pending).toBe(0);
    s.flush();
    expect(s.today).toBe(0);
  });

  it('手動從暫存刪掉那筆（正文仍是刪除後）再復原：不報錯、不誤刪別筆、字數照樣抵銷；重做再收一筆', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    s.flush();
    const [id] = [...s.items.keys()];
    s.items.set('other-item', { ...s.items.get(id)! }); // 使用者另一筆暫存
    s.items.delete(id); // 手動刪除（暫存頁刪除）
    expect(() => s.step('undo')).not.toThrow();
    expect(s.value).toBe(LONG);
    expect([...s.items.keys()], '別筆暫存不受影響').toEqual(['other-item']);
    s.flush();
    expect(s.pending).toBe(0);
    expect(s.today, '救回的字不算新寫').toBe(0);

    s.step('redo');
    expect(s.value).toBe('');
    expect(s.items.size, '字又被刪掉，重新收進暫存').toBe(2);
    s.flush();
    expect(s.today).toBe(0);
    s.step('undo');
    s.flush();
    expect(s.today).toBe(0);
    expect([...s.items.keys()]).toEqual(['other-item']);
  });
});

describe('WO-178：其他', () => {
  it('復原一般輸入不影響暫存', () => {
    const s = createSim(LONG);
    s.deleteRange(0, LONG.length);
    s.step('undo');
    s.type('字');
    s.step('undo');
    expect(s.items.size).toBe(0);
    expect(s.pending).toBe(0);
  });

  it('已綁暫存的那一步不與後續編輯合併，綁定不會遺失', () => {
    const history = createUndoHistory({ now: () => 0, mergeMs: 10_000 });
    history.bind('b/c', 'abcdef');
    history.record('abcde', 5, 5, 'delete');
    history.bindTrash('abcde', {
      itemId: 'x',
      wordDelta: -1,
      snapshot: { deletedText: 'f', wordCount: 1, beforeAnchor: '', afterAnchor: '', charOffset: 5 },
    });
    // 沒綁定時 delete 接著 delete 會合併；已綁定就必須獨立一步
    history.record('abcd', 4, 4, 'delete');
    expect(history.size()).toBe(2);
    history.undo();
    expect(history.current()?.trash?.itemId).toBe('x');
  });
});

describe('WO-178：接線守衛', () => {
  const surface = readFileSync(new URL('../editor/useWritingSurface.ts', import.meta.url), 'utf8');

  it('hook 建立同步器並由它處理收進暫存與舊路徑撤回', () => {
    expect(surface).toContain('createTrashUndoSync(');
    expect(surface).toContain('trashSync.captured(next,');
    expect(surface).toContain('trashSync.legacyUndone(');
  });

  it('復原先取得離開的綁定、確定有得走才撤回，且都在 process 之前；重做／抵達後以綁定重建', () => {
    const start = surface.indexOf('historyStepRef.current = (direction)');
    expect(start).toBeGreaterThanOrEqual(0);
    const block = surface.slice(start, start + 4800);
    const marks = [
      'trashSync.departing(direction)',
      'history.undo()',
      'trashSync.retract(departing)',
      'trashSync.needsRecreate()',
      "process('type')",
      'trashSync.recreate(entry.text)',
    ].map((m) => block.indexOf(m));
    expect(marks.every((i) => i >= 0), `缺少接線：${marks.join(',')}`).toBe(true);
    expect([...marks].sort((a, b) => a - b)).toEqual(marks);
  });
});
