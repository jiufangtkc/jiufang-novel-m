/**
 * WO-184：寬版目錄右邊線。滑鼠或手指左右拖曳調整寬度，滑鼠雙擊或手指雙點恢復預設，左右鍵也能調。
 * 手指雙點由元件自己判斷：有些瀏覽器（實測 Chromium 131）觸控點兩下不會送出 dblclick。
 */
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { TREE_RESIZE_ARIA, TREE_RESIZE_HINT } from '../copy/treeResizeCopy';
import { clampTreeWidth, TREE_WIDTH_MIN } from '../layout/treeSidebarWidth';
import './treeResize.css';

const KEY_STEP = 16;
/** 移動超過這個距離才算拖曳，點一下時的晃動不改寬度。手指晃動比滑鼠大。 */
const DRAG_THRESHOLD = 3;
const TOUCH_DRAG_THRESHOLD = 10;
/** 手指雙點：第一下放開到第二下按下的最長時間，以及兩下的最遠距離。 */
const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_DISTANCE = 40;

export function TreeResizeHandle({
  width,
  max,
  onResize,
  onCommit,
  onReset,
}: {
  width: number;
  max: number;
  /** 拖曳中：只改畫面。 */
  onResize: (width: number) => void;
  /** 放開或按鍵：記住這個寬度。null 表示這次沒有改寬度。 */
  onCommit: (width: number | null) => void;
  onReset: () => void;
}) {
  const stopDrag = useRef<(() => void) | null>(null);
  const pointerType = useRef('mouse');
  /** 上一下手指點擊；中間只要有拖曳、取消或滑鼠按下就清掉。 */
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  // 拖到一半元件卸載（例如進專注模式）也要收掉監聽與樣式。
  useEffect(() => () => stopDrag.current?.(), []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || stopDrag.current) return;
    // 擋掉選字與原生拖曳
    event.preventDefault();
    const { pointerId, clientX: startX, clientY: startY } = event;
    const touch = event.pointerType !== 'mouse';
    const threshold = touch ? TOUCH_DRAG_THRESHOLD : DRAG_THRESHOLD;
    pointerType.current = event.pointerType;
    const previous = lastTap.current;
    lastTap.current = null;
    const secondTap =
      touch &&
      previous != null &&
      event.timeStamp - previous.time <= DOUBLE_TAP_MS &&
      Math.hypot(startX - previous.x, startY - previous.y) <= DOUBLE_TAP_DISTANCE;
    const startWidth = width;
    let next = startWidth;
    let moved = false;
    /** 手指一直留在原地；上下滑動不改寬度，但也不算點擊。 */
    let still = true;
    const root = document.documentElement;
    root.classList.add('is-tree-resizing');

    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) >= threshold) still = false;
      if (!moved && Math.abs(e.clientX - startX) < threshold) return;
      moved = true;
      next = clampTreeWidth(startWidth + e.clientX - startX, max);
      onResize(next);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', stop);
      root.classList.remove('is-tree-resizing');
      stopDrag.current = null;
      // 沒拖動（點一下、雙擊）或拖回原位，就不改偏好
      onCommit(next !== startWidth ? next : null);
    };
    const end = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      stop();
      if (!touch || !still || e.type !== 'pointerup') return;
      if (secondTap) onReset();
      else lastTap.current = { time: e.timeStamp, x: startX, y: startY };
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', stop);
    stopDrag.current = stop;
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowLeft' ? -KEY_STEP : KEY_STEP;
    const next = clampTreeWidth(width + step, max);
    if (next !== width) onCommit(next);
  }

  return (
    <div className="tree-resize">
      <div
        className="tree-resize-handle"
        data-testid="tree-resize-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label={TREE_RESIZE_ARIA}
        aria-valuenow={width}
        aria-valuemin={TREE_WIDTH_MIN}
        aria-valuemax={max}
        title={TREE_RESIZE_HINT}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onDoubleClick={() => {
          // 手指雙點已在放開時處理，瀏覽器若也送出 dblclick 就不再做一次
          if (pointerType.current === 'mouse') onReset();
        }}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
