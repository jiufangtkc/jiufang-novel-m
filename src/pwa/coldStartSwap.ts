/**
 * WO-159：冷啟動直接換新版。
 *
 * 新版 Service Worker 改成「下載好就待命，不自己接手」。若使用者沒按「現在更新」，
 * 下次完全關掉再打開（頁面重新載入）時，在畫面渲染前就把待命版換上來，不靠瀏覽器自己的脾氣
 * （iPhone 主畫面 App 的行為無法在開發機器驗證）。
 *
 * 限制：
 * - 只在頁面載入時做；從背景切回來不是重新載入，不會進來，也不聽 visibilitychange／focus／pageshow。
 * - 接收路徑與帶 dailyWriteTransfer 參數的載入不做（不打斷日日寫傳送）。
 * - 剛換過版（旗標在冷卻時間內）不再做，避免無限重載；旗標放 sessionStorage（比照 handOff.ts）。
 * - 取不到 registration、逾時、任何錯誤都略過，照常畫畫面，不能讓 App 打不開。
 */
import { isReceivePath } from '../receive/handOff';

export const COLD_SWAP_FLAG_NAME = 'jiufang-novel-m.cold-start-swap.v1';
/** 等新版接手的上限（毫秒）；逾時就照常畫畫面。 */
export const COLD_SWAP_TIMEOUT_MS = 3000;
/** 換版後這段時間內不再做第二次。 */
export const COLD_SWAP_COOLDOWN_MS = 30_000;

export interface ColdStartSwapEnv {
  pathname: string;
  search: string;
  nowMs: () => number;
  /** 讀、寫「上次換版時間」旗標（sessionStorage）；讀寫失敗視為沒有旗標。 */
  readFlag: () => number | null;
  writeFlag: (atMs: number) => void;
  /** 找等待中的新版；有就回傳「送出 SKIP_WAITING」的函式，沒有或取不到回 null。 */
  findWaiting: () => Promise<(() => void) | null>;
  /** 註冊「接手」事件，只觸發一次。 */
  onceControllerChange: (listener: () => void) => void;
  reload: () => void;
  setTimer: (listener: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

/** 回 true 代表已換版並重新載入，呼叫端不要再畫畫面；其餘（含任何錯誤）回 false。 */
export async function swapWaitingOnColdStart(env: ColdStartSwapEnv): Promise<boolean> {
  try {
    if (isReceivePath(env.pathname)) return false;
    if (new URLSearchParams(env.search).has('dailyWriteTransfer')) return false;
    const flaggedAt = env.readFlag();
    if (flaggedAt != null && env.nowMs() - flaggedAt < COLD_SWAP_COOLDOWN_MS) return false;

    let timerHandle: unknown;
    const timedOut = new Promise<null>((resolve) => {
      timerHandle = env.setTimer(() => resolve(null), COLD_SWAP_TIMEOUT_MS);
    });
    const postSkipWaiting = await Promise.race([env.findWaiting(), timedOut]);
    if (!postSkipWaiting) {
      env.clearTimer(timerHandle);
      return false;
    }

    const swapped = new Promise<boolean>((resolve) => {
      env.onceControllerChange(() => resolve(true));
    });
    env.writeFlag(env.nowMs());
    postSkipWaiting();
    const done = await Promise.race([swapped, timedOut.then(() => false)]);
    env.clearTimer(timerHandle);
    if (!done) return false;
    env.reload();
    return true;
  } catch {
    return false;
  }
}

export function browserColdStartSwapEnv(): ColdStartSwapEnv {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  return {
    pathname: window.location.pathname,
    search: window.location.search,
    nowMs: () => Date.now(),
    readFlag: () => {
      try {
        const raw = sessionStorage.getItem(COLD_SWAP_FLAG_NAME);
        const value = raw == null ? NaN : Number(raw);
        return Number.isFinite(value) ? value : null;
      } catch {
        return null;
      }
    },
    writeFlag: (atMs) => {
      try {
        sessionStorage.setItem(COLD_SWAP_FLAG_NAME, String(atMs));
      } catch {
        // 私人瀏覽可能不准寫入；最壞多換一次。
      }
    },
    findWaiting: async () => {
      const registration = await sw?.getRegistration();
      const waiting = registration?.waiting;
      return waiting ? () => waiting.postMessage({ type: 'SKIP_WAITING' }) : null;
    },
    onceControllerChange: (listener) => {
      sw?.addEventListener('controllerchange', listener, { once: true });
    },
    reload: () => window.location.reload(),
    setTimer: (listener, ms) => window.setTimeout(listener, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
  };
}
