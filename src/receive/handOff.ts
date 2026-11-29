/**
 * WO-145 第一輪返工（必修 3）：升版後第一次從日日寫傳送的交回機制。
 *
 * 已安裝 0.11.0 的 PWA，舊 Service Worker 會把 /from-daily-write 當一般導覽，回傳快取的主 index.html。
 * 這種情況只能靠「新版 Service Worker 接手」解決：新版把接收路徑排除在 navigateFallback 之外，
 * 並用 skipWaiting＋clientsClaim 立即接手。這個檔處理「主程式被送到接收路徑」時的交回：
 * 等新版接手後重新載入同一網址（改走網路，取到薄接收頁）；最多一次，不會無限重載。
 *
 * 限制（寫在交接）：舊主頁回應已帶舊的 COOP，日日寫手上的 opener 在那一刻已斷，
 * 交回後的薄接收頁沒有 opener，無法送 ready；薄接收頁會明說「請回日日寫再傳一次」，第二次即成功。
 */

const RECEIVE_PATH_PATTERN = /^\/from-daily-write(?:\.html|\/)?$/;
export const HAND_OFF_FLAG_KEY = 'jiufang-novel-m.receive-hand-off.v1';
/** 等新版接手的上限；逾時仍重新載入一次。 */
export const HAND_OFF_TIMEOUT_MS = 8000;

export function isReceivePath(pathname: string): boolean {
  return RECEIVE_PATH_PATTERN.test(pathname);
}

export interface HandOffEnv {
  pathname: string;
  hasController: boolean;
  /** 讀、寫「已交回過」旗標（sessionStorage）；讀寫失敗視為沒有旗標。 */
  readFlag: () => boolean;
  writeFlag: () => void;
  reload: () => void;
  /** 觸發 Service Worker 更新檢查；失敗忽略。 */
  requestUpdate: () => void;
  /** 註冊「接手」事件，只觸發一次。 */
  onceControllerChange: (listener: () => void) => void;
  setTimer: (listener: () => void, ms: number) => void;
}

/** 回 true 代表這次載入是「被送到接收路徑的主程式」，呼叫端不要再畫主畫面。 */
export function handOffToReceivePage(env: HandOffEnv): boolean {
  if (!isReceivePath(env.pathname)) return false;
  if (env.readFlag()) return true; // 已交回過一次：不再重載，避免無限迴圈。
  env.writeFlag();
  let done = false;
  const reloadOnce = () => {
    if (done) return;
    done = true;
    env.reload();
  };
  if (!env.hasController) {
    reloadOnce();
    return true;
  }
  env.onceControllerChange(reloadOnce);
  env.requestUpdate();
  env.setTimer(reloadOnce, HAND_OFF_TIMEOUT_MS);
  return true;
}

export function browserHandOffEnv(): HandOffEnv {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  return {
    pathname: window.location.pathname,
    hasController: Boolean(sw?.controller),
    readFlag: () => {
      try {
        return sessionStorage.getItem(HAND_OFF_FLAG_KEY) === '1';
      } catch {
        return false;
      }
    },
    writeFlag: () => {
      try {
        sessionStorage.setItem(HAND_OFF_FLAG_KEY, '1');
      } catch {
        // 私人瀏覽可能不准寫入；最壞多重載一次。
      }
    },
    reload: () => window.location.reload(),
    requestUpdate: () => {
      void sw?.getRegistration().then((registration) => registration?.update()).catch(() => undefined);
    },
    onceControllerChange: (listener) => {
      sw?.addEventListener('controllerchange', listener, { once: true });
    },
    setTimer: (listener, ms) => {
      window.setTimeout(listener, ms);
    },
  };
}
