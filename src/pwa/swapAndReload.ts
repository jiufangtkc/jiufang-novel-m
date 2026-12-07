/**
 * WO-159：「現在更新」真正換版並重新載入。
 *
 * vite-plugin-pwa 的 updateSW(true) 只有在 workbox 認定這次更新是「isUpdate」時才會幫忙重新載入；
 * 瀏覽器自己偵測到的更新（不是這個頁面用 workbox 觸發的）不是 isUpdate，新版接手了卻不重新載入，
 * 畫面就停在舊程式碼上（真實 Service Worker 測試 (d) 實測重現）。
 * 所以這裡自己等「接手」事件再重新載入一次。
 *
 * 等了一陣子還沒接手：**不重新載入**（重載到仍是舊版的頁面沒有意義），只讓 promise 以錯誤結束，
 * 更新流程因此解除忙碌、按鈕恢復可按、提示保留，使用者可以再按一次。
 * 但接手事件之後才來（含逾時之後）仍然重新載入一次，因為那是我們自己要求的換版。
 * 換版要求本身失敗時，就忽略之後的接手事件（可能是別的分頁造成的），不重新載入。
 */
/** 等多久還沒接手，就讓按鈕恢復可按（不重新載入）。 */
export const SWAP_WAIT_TAKEOVER_MS = 4000;
export const SWAP_TIMEOUT_MESSAGE = 'swap-timeout';

export interface SwapAndReloadEnv {
  /** 送出換版要求（updateSW(true)）。 */
  requestSwap: () => Promise<void>;
  /** 註冊「接手」事件，只觸發一次。 */
  onceControllerChange: (listener: () => void) => void;
  reload: () => void;
  setTimer: (listener: () => void, ms: number) => unknown;
}

/**
 * 最近一次嘗試的編號。逾時後使用者可以再按一次，前一次嘗試留下的接手監聽器就作廢（交給最新的一次），
 * 這樣同一次接手事件只會重載一次。
 */
let latestAttempt = 0;

/**
 * 回傳的 promise 等到「實際重新載入」才完成：從按下「現在更新」到頁面重載，更新流程都保持忙碌、
 * 按鈕維持 disabled。換版要求失敗或逾時沒接手，promise 失敗（解除忙碌）。
 */
export function swapAndReload(env: SwapAndReloadEnv): Promise<void> {
  latestAttempt += 1;
  const attempt = latestAttempt;
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let requestFailed = false;
    let reloaded = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    env.onceControllerChange(() => {
      if (attempt !== latestAttempt || requestFailed || reloaded) return;
      reloaded = true;
      env.reload();
      if (!settled) {
        settled = true;
        resolve();
      }
    });
    env.setTimer(() => fail(new Error(SWAP_TIMEOUT_MESSAGE)), SWAP_WAIT_TAKEOVER_MS);
    env.requestSwap().catch((error: unknown) => {
      requestFailed = true;
      fail(error);
    });
  });
}

export function browserSwapAndReloadEnv(requestSwap: () => Promise<void>): SwapAndReloadEnv {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  return {
    requestSwap,
    onceControllerChange: (listener) => {
      sw?.addEventListener('controllerchange', listener, { once: true });
    },
    reload: () => window.location.reload(),
    setTimer: (listener, ms) => window.setTimeout(listener, ms),
  };
}
