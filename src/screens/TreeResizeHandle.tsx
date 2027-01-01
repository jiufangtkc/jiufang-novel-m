/**
 * WO-184：寬版目錄右邊線。滑鼠或手指左右拖曳調整寬度，雙擊恢復預設，左右鍵也能調。
 */
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { TREE_RESIZE_ARIA, TREE_RESIZE_HINT } from '../copy/treeResizeCopy';
import { clampTreeWidth, TREE_WIDTH_MIN } from '../layout/treeSidebarWidth';
import './treeResize.css';

const KEY_STEP = 16;
/** 移動超過這個距離才算拖曳，點一下時手指的晃動不改寬度。 */
const DRAG_THRESHOLD = 3;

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
  // 拖到一半元件卸載（例如進專注模式）也要收掉監聽與樣式。
  useEffect(() => () => stopDrag.current?.(), []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || stopDrag.current) return;
    // 擋掉選字與原生拖曳
    event.preventDefault();
    const { pointerId, clientX: startX } = event;
    const startWidth = width;
    let next = startWidth;
    let moved = false;
    const root = document.documentElement;
    root.classList.add('is-tree-resizing');

    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (!moved && Math.abs(e.clientX - startX) < DRAG_THRESHOLD) return;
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
      if (e.pointerId === pointerId) stop();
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
        onDoubleClick={onReset}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
