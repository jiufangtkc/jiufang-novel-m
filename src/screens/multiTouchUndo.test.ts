import { describe, expect, it } from 'vitest';
import {
  TAP_MAX_MOVE_PX,
  TAP_MAX_MS,
  createMultiTouchTapDetector,
  type TouchPoint,
} from './multiTouchUndo';

const finger = (id: number, x = 100, y = 100): TouchPoint => ({ id, x: x + id * 40, y });

describe('WO-173 多指輕點偵測', () => {
  it('兩指輕點：兩指同時放下、很快離開 → 復原', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1)], 0);
    d.update([finger(1), finger(2)], 10);
    expect(d.end(1, 80)).toBeNull();
    expect(d.end(0, 90)).toBe('undo');
  });

  it('三指輕點 → 重做', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1)], 0);
    d.update([finger(1), finger(2)], 5);
    d.update([finger(1), finger(2), finger(3)], 10);
    expect(d.end(2, 80)).toBeNull();
    expect(d.end(1, 85)).toBeNull();
    expect(d.end(0, 90)).toBe('redo');
  });

  it('三指先放掉一指變成兩指時，不會誤觸兩指復原', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2), finger(3)], 0);
    // 先放掉一指，剩兩指：這時還不能判定
    expect(d.end(2, 50)).toBeNull();
    // 最後兩指離開：整段手勢最多三指，只會是重做，不是復原
    expect(d.end(1, 60)).toBeNull();
    expect(d.end(0, 70)).toBe('redo');
  });

  it('單指輕點不觸發（那是一般點選）', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1)], 0);
    expect(d.end(0, 50)).toBeNull();
  });

  it('四指（含以上）不觸發', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2), finger(3), finger(4)], 0);
    expect(d.end(3, 40)).toBeNull();
    expect(d.end(2, 45)).toBeNull();
    expect(d.end(1, 50)).toBeNull();
    expect(d.end(0, 55)).toBeNull();
  });

  it('先三指又收成兩指再補到四指，也不觸發', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2)], 0);
    d.update([finger(1), finger(2), finger(3), finger(4)], 10);
    expect(d.end(0, 60)).toBeNull();
  });

  it('任一指移動超過門檻（滑動）不觸發', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2)], 0);
    d.update([finger(1), { ...finger(2), y: 100 + TAP_MAX_MOVE_PX + 1 }], 30);
    expect(d.end(0, 60)).toBeNull();
  });

  it('兩指捏合（距離變小）不觸發', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2)], 0);
    d.update([{ ...finger(1), x: finger(1).x + 30 }, { ...finger(2), x: finger(2).x - 30 }], 40);
    expect(d.end(0, 80)).toBeNull();
  });

  it('移動剛好在門檻內仍算輕點；中途移出去又回到原位也算超標', () => {
    const ok = createMultiTouchTapDetector();
    ok.update([finger(1), finger(2)], 0);
    ok.update([{ ...finger(1), x: finger(1).x + TAP_MAX_MOVE_PX }, finger(2)], 20);
    expect(ok.end(0, 60)).toBe('undo');

    const wandered = createMultiTouchTapDetector();
    wandered.update([finger(1), finger(2)], 0);
    wandered.update([{ ...finger(1), x: finger(1).x + 50 }, finger(2)], 20);
    wandered.update([finger(1), finger(2)], 40);
    expect(wandered.end(0, 60)).toBeNull();
  });

  it('按住超過時間門檻不觸發', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2)], 0);
    expect(d.end(0, TAP_MAX_MS + 1)).toBeNull();
  });

  it('剛好在時間門檻內仍觸發', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2)], 0);
    expect(d.end(0, TAP_MAX_MS)).toBe('undo');
  });

  it('touchcancel 後整段取消，之後那根手指離開也不觸發', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2)], 0);
    d.cancel();
    expect(d.end(0, 50)).toBeNull();
  });

  it('一次手勢判定完會清乾淨，下一次從頭算', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2)], 0);
    expect(d.end(0, 50)).toBe('undo');
    d.update([finger(1), finger(2), finger(3)], 1000);
    expect(d.end(0, 1050)).toBe('redo');
  });

  it('上一次超標不會牽連下一次', () => {
    const d = createMultiTouchTapDetector();
    d.update([finger(1), finger(2)], 0);
    expect(d.end(0, 900)).toBeNull();
    d.update([finger(1), finger(2)], 2000);
    expect(d.end(0, 2050)).toBe('undo');
  });
});
