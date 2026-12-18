/**
 * WO-171：溫和的主動檢查更新。
 *
 * 桌面安裝版（特別是 Edge 常駐視窗）可能很久才被瀏覽器自己檢查一次，所以在
 * 「從背景切回前景」與「網路恢復」時，距離上次檢查超過冷卻時間才呼叫 registration.update()。
 * 只是檢查：找到新版一樣走原本的更新提示條，由作者自己按「現在更新」；這裡不重載、不碰焦點。
 * 任何失敗（離線、瀏覽器拒絕）都靜默略過。
 */

/** 兩次檢查之間至少隔多久（毫秒）：10 分鐘。 */
export const UPDATE_CHECK_COOLDOWN_MS = 10 * 60 * 1000;

export interface UpdateCheckEnv {
  nowMs: () => number;
  /** 呼叫 registration.update()。 */
  update: () => Promise<unknown>;
  /** 註冊「回到前景」與「網路恢復」事件，回傳取消函式。 */
  listen: (onWake: () => void) => () => void;
}

/** 開始監聽；註冊當下算作剛檢查過。回傳停止函式。 */
export function startUpdateCheck(env: UpdateCheckEnv): () => void {
  let lastCheckMs = env.nowMs();
  let checking = false;
  const check = () => {
    if (checking) return;
    const now = env.nowMs();
    if (now - lastCheckMs < UPDATE_CHECK_COOLDOWN_MS) return;
    lastCheckMs = now;
    checking = true;
    let result: Promise<unknown>;
    try {
      result = env.update();
    } catch {
      checking = false;
      return;
    }
    result.then(
      () => {
        checking = false;
      },
      () => {
        checking = false;
      },
    );
  };
  return env.listen(check);
}

export function browserUpdateCheckEnv(registration: ServiceWorkerRegistration): UpdateCheckEnv {
  return {
    nowMs: () => Date.now(),
    update: () => registration.update(),
    listen: (onWake) => {
      const onVisibility = () => {
        if (document.visibilityState === 'visible') onWake();
      };
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('online', onWake);
      return () => {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('online', onWake);
      };
    },
  };
}
