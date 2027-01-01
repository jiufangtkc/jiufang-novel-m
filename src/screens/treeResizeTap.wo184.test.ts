import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TreeResizeHandle } from './TreeResizeHandle';

/**
 * WO-184：手指雙點與滑鼠雙擊的判斷。直接呼叫元件拿到事件處理函式，用假的 window 送指標事件。
 * 瀏覽器實際送出哪些事件，由 treeResize.wo184.browser.test.ts 檢查。
 */
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: <T>(current: T) => ({ current }),
  useEffect: () => {},
}));

let listeners = new EventTarget();

beforeEach(() => {
  listeners = new EventTarget();
  vi.stubGlobal('window', listeners);
  vi.stubGlobal('document', { documentElement: { classList: { add() {}, remove() {} } } });
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const onResize = vi.fn();
  const onCommit = vi.fn();
  const onReset = vi.fn();
  const element = TreeResizeHandle({ width: 380, max: 480, onResize, onCommit, onReset });
  const props = element.props.children.props;
  let id = 0;

  function send(type: string, init: { time: number; x: number; y: number; id: number }) {
    const event = new Event(type);
    Object.defineProperties(event, {
      pointerId: { value: init.id },
      clientX: { value: init.x },
      clientY: { value: init.y },
      timeStamp: { value: init.time },
    });
    listeners.dispatchEvent(event);
  }

  /** 按下到放開（或取消）。dx、dy 是放開前移動的距離。 */
  function press(time: number, { type = 'touch', x = 300, y = 400, dx = 0, dy = 0, end = 'pointerup' } = {}) {
    id += 1;
    props.onPointerDown({ button: 0, pointerType: type, pointerId: id, clientX: x, clientY: y, timeStamp: time, preventDefault() {} });
    if (dx || dy) send('pointermove', { time: time + 20, x: x + dx, y: y + dy, id });
    send(end, { time: time + 50, x: x + dx, y: y + dy, id });
  }

  return { press, doubleClick: () => props.onDoubleClick(), onResize, onCommit, onReset };
}

describe('WO-184 手指雙點恢復預設寬度', () => {
  it.each(['touch', 'pen'])('%s 點兩下恢復一次；瀏覽器再送 dblclick 也不重做', (type) => {
    const t = setup();
    t.press(1000, { type });
    expect(t.onReset).not.toHaveBeenCalled();
    t.press(1150, { type });
    t.doubleClick();
    expect(t.onReset).toHaveBeenCalledTimes(1);
  });

  it('手指小晃動仍算點擊，不改寬度', () => {
    const t = setup();
    t.press(1000, { dx: 6, dy: 4 });
    t.press(1150, { dx: -5 });
    expect(t.onReset).toHaveBeenCalledTimes(1);
    expect(t.onResize).not.toHaveBeenCalled();
  });

  it('隔太久、點太遠或第三下，不會多恢復', () => {
    const slow = setup();
    slow.press(1000);
    slow.press(1500);
    const far = setup();
    far.press(1000);
    far.press(1150, { y: 500 });
    expect(slow.onReset).not.toHaveBeenCalled();
    expect(far.onReset).not.toHaveBeenCalled();

    const triple = setup();
    triple.press(1000);
    triple.press(1150);
    triple.press(1300);
    expect(triple.onReset).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['左右拖曳', { dx: 60 }],
    ['上下滑動', { dy: 60 }],
    ['取消的觸控', { end: 'pointercancel' }],
    ['滑鼠按下', { type: 'mouse' }],
  ])('%s不算點擊，夾在前後都不會湊成雙點', (_label, other) => {
    const before = setup();
    before.press(1000, other);
    before.press(1150);
    const after = setup();
    after.press(1000);
    after.press(1150, other);
    const between = setup();
    between.press(1000);
    between.press(1100, other);
    between.press(1200);
    for (const t of [before, after, between]) expect(t.onReset).not.toHaveBeenCalled();
  });

  it('滑鼠仍由 dblclick 恢復，拖曳仍記住新寬度', () => {
    const t = setup();
    t.press(1000, { type: 'mouse' });
    t.press(1150, { type: 'mouse' });
    expect(t.onReset).not.toHaveBeenCalled();
    t.doubleClick();
    expect(t.onReset).toHaveBeenCalledTimes(1);
    t.press(2000, { dx: 60 });
    expect(t.onCommit).toHaveBeenLastCalledWith(440);
  });
});
