/**
 * WO-164：「現在更新」真正換版並重新載入（修正 WO-159 的洞）。
 *
 * 舊做法只在「這個分頁自己送出換版、等到接手事件」時才重新載入。
 * 但新版可能已被別的分頁換上（別的分頁按了更新，或別的分頁冷啟動時自動換版），
 * 這個分頁手上沒有「等待中的新版」可叫醒，也不會有接手事件，按了沒有任何反應，提示也不會消失。
 *
 * 現在：
 * 1. 按下後先看有沒有等待中的新版；沒有（已被換上）就直接重新載入，不送換版要求。
 * 2. 有的話先掛接手監聽，再送換版要求；接手事件來了就重新載入。
 * 3. 保險：送出後 SWAP_FALLBACK_RELOAD_MS 內沒接手，就直接重新載入。
 *    重新載入後若新版仍在待命，冷啟動換版（coldStartSwap）會在畫面渲染前把它換上來。
 * 同一次嘗試最多重新載入一次；稿子在呼叫這裡之前已由更新流程暫存成功。
 * 這反轉了 WO-159「等不到接手就不重載」的取捨：重載到仍是舊版的頁面，最壞是提示再出現一次，不會損失稿子。
 */
/** 送出換版要求後，等多久還沒接手，就直接重新載入。 */
export const SWAP_FALLBACK_RELOAD_MS = 2500;

export interface SwapAndReloadEnv {
  /** 送出換版要求（updateSW(true)）。 */
  requestSwap: () => Promise<void>;
  /** 目前有沒有等待中的新版；false ＝ 新版已被別的分頁換上，或根本沒有待命版。 */
  hasWaiting: () => Promise<boolean>;
  /** 註冊「接手」事件，只觸發一次。 */
  onceControllerChange: (listener: () => void) => void;
  reload: () => void;
  setTimer: (listener: () => void, ms: number) => unknown;
}

/** 最近一次嘗試的編號；舊嘗試留下的監聽器與計時作廢，同一次換版只重載一次。 */
let latestAttempt = 0;

/** 回傳的 promise 等到「實際重新載入」才完成，期間更新流程保持忙碌、按鈕維持 disabled。 */
export function swapAndReload(env: SwapAndReloadEnv): Promise<void> {
  latestAttempt += 1;
  const attempt = latestAttempt;
  return new Promise<void>((resolve) => {
    let reloaded = false;
    const reloadOnce = () => {
      if (attempt !== latestAttempt || reloaded) return;
      reloaded = true;
      env.reload();
      resolve();
    };
    env.onceControllerChange(reloadOnce);
    env.setTimer(reloadOnce, SWAP_FALLBACK_RELOAD_MS);
    void (async () => {
      let waiting = true;
      try {
        waiting = await env.hasWaiting();
      } catch {
        waiting = true;
      }
      if (!waiting) {
        reloadOnce();
        return;
      }
      try {
        await env.requestSwap();
      } catch {
        // 換版要求失敗：不另外處理，等保險計時重新載入。
      }
    })();
  });
}

/**
 * WO-171：直接對等待中的新版送 SKIP_WAITING（不靠 updateSW 是否有找到 waiting），
 * 再呼叫 vite-plugin-pwa 的 updateSW(true) 當相容的第二道；接手由 controllerchange 觸發單次重載。
 */
export function browserSwapAndReloadEnv(updateSW: () => Promise<void>): SwapAndReloadEnv {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  return {
    requestSwap: async () => {
      const registration = await sw?.getRegistration();
      registration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
      await updateSW();
    },
    hasWaiting: async () => {
      const registration = await sw?.getRegistration();
      return Boolean(registration?.waiting);
    },
    onceControllerChange: (listener) => {
      sw?.addEventListener('controllerchange', listener, { once: true });
    },
    reload: () => window.location.reload(),
    setTimer: (listener, ms) => window.setTimeout(listener, ms),
  };
}
