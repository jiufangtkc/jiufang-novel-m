/**
 * WO-173：多指輕點偵測（純邏輯，不碰畫面）。
 *
 * 整段手勢從第一根手指放下算起，到最後一根手指離開才判定：
 * - 全程最多同時 2 指、每指都沒怎麼動、時間夠短 → 復原
 * - 全程最多同時 3 指、同上 → 重做
 * - 4 指以上、任一指動超過門檻（捏合、滑動）、按太久、touchcancel → 什麼都不做
 * 用「全程最多幾指」判斷，所以 3 指先放掉 1 指變成 2 指，也不會誤判成復原。
 */

export const TAP_MAX_MOVE_PX = 14;
export const TAP_MAX_MS = 350;

export type MultiTouchAction = 'undo' | 'redo';

export interface TouchPoint {
  id: number;
  x: number;
  y: number;
}

export interface TapDetectorOptions {
  maxMovePx?: number;
  maxMs?: number;
}

interface Track {
  startX: number;
  startY: number;
  maxMove: number;
}

export function createMultiTouchTapDetector(options: TapDetectorOptions = {}) {
  const maxMovePx = options.maxMovePx ?? TAP_MAX_MOVE_PX;
  const maxMs = options.maxMs ?? TAP_MAX_MS;
  let tracks = new Map<number, Track>();
  let maxTouches = 0;
  let startedAt = 0;
  let spoiled = false;

  const clear = () => {
    tracks = new Map();
    maxTouches = 0;
    startedAt = 0;
    spoiled = false;
  };

  const follow = (points: TouchPoint[], at: number) => {
    for (const point of points) {
      const track = tracks.get(point.id);
      if (!track) {
        tracks.set(point.id, { startX: point.x, startY: point.y, maxMove: 0 });
        continue;
      }
      const moved = Math.hypot(point.x - track.startX, point.y - track.startY);
      if (moved > track.maxMove) track.maxMove = moved;
      if (moved > maxMovePx) spoiled = true;
    }
    if (startedAt && at - startedAt > maxMs) spoiled = true;
  };

  return {
    /** touchstart／touchmove：帶入目前所有還在螢幕上的手指。 */
    update(points: TouchPoint[], at: number) {
      if (maxTouches === 0) startedAt = at;
      follow(points, at);
      if (points.length > maxTouches) maxTouches = points.length;
      if (maxTouches >= 4) spoiled = true;
    },
    /** touchend：remaining 是還在螢幕上的手指數。最後一根離開時回傳判定結果。 */
    end(remaining: number, at: number): MultiTouchAction | null {
      if (maxTouches === 0) return null;
      if (remaining > 0) {
        if (startedAt && at - startedAt > maxMs) spoiled = true;
        return null;
      }
      const fingers = maxTouches;
      const tooLong = at - startedAt > maxMs;
      const ok = !spoiled && !tooLong;
      clear();
      if (!ok) return null;
      if (fingers === 2) return 'undo';
      if (fingers === 3) return 'redo';
      return null;
    },
    cancel() {
      clear();
    },
  };
}

export type MultiTouchTapDetector = ReturnType<typeof createMultiTouchTapDetector>;

function pointsOf(list: TouchList): TouchPoint[] {
  const out: TouchPoint[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const touch = list.item(i);
    if (touch) out.push({ id: touch.identifier, x: touch.clientX, y: touch.clientY });
  }
  return out;
}

/**
 * 掛在正文框上。只聽不擋：不 preventDefault、不 blur，所以單指點選、捲動、鍵盤都照舊。
 * 回傳解除函式。
 */
export function attachMultiTouchTap(
  target: HTMLElement,
  onAction: (action: MultiTouchAction) => void,
  options: TapDetectorOptions & { now?: () => number } = {},
): () => void {
  const detector = createMultiTouchTapDetector(options);
  const now = options.now ?? (() => performance.now());
  const onStart = (event: TouchEvent) => detector.update(pointsOf(event.touches), now());
  const onMove = (event: TouchEvent) => detector.update(pointsOf(event.touches), now());
  const onEnd = (event: TouchEvent) => {
    const action = detector.end(event.touches.length, now());
    if (action) onAction(action);
  };
  const onCancel = () => detector.cancel();
  target.addEventListener('touchstart', onStart, { passive: true });
  target.addEventListener('touchmove', onMove, { passive: true });
  target.addEventListener('touchend', onEnd, { passive: true });
  target.addEventListener('touchcancel', onCancel, { passive: true });
  return () => {
    target.removeEventListener('touchstart', onStart);
    target.removeEventListener('touchmove', onMove);
    target.removeEventListener('touchend', onEnd);
    target.removeEventListener('touchcancel', onCancel);
  };
}
