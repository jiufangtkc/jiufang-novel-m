/**
 * WO-159：新版待命時的更新提示流程（純邏輯，環境由外面注入，好測）。
 *
 * 規則：
 * - 新版只在背景下載、待命；是否換版由使用者按「現在更新」決定，這裡不會自己換版。
 * - 要先跟「立刻暫存稿子」同一套暫存成功，才顯示提示；暫存失敗、丟例外都不顯示，記成「待重試」。
 * - 待重試：下一次存檔成功或暫存成功後再試一次；同一時間最多跑一次。
 * - 使用者按 ×：本次開啟期間不再顯示（頁面重新載入才重置）。
 * - 「現在更新」：先等進行中的存檔（有上限）→ 再暫存 → 暫存成功才換版；沒成功就不換、提示留著。
 * - 沒有開著的稿子（回傳 'none'）視為沒有東西要暫存，等同暫存成功。
 */

export type StashOutcome = 'ok' | 'failed' | 'none';

/** 等進行中存檔的上限；逾時視同存完，不無限等待。 */
export const UPDATE_WAIT_SAVE_MS = 10_000;
/** WO-171：按「現在更新」後暫存等太久的上限；逾時視為暫存沒成功（給提示、按鈕恢復），不讓按鈕永遠卡住。 */
export const UPDATE_STASH_TIMEOUT_MS = 20_000;

export interface UpdateFlowDeps {
  /** 與「立刻暫存稿子」同一套暫存；不跳 toast。 */
  stash: (options: { inPlace: boolean }) => Promise<StashOutcome>;
  /** 進行中的存檔（沒有就 null）；不論成功失敗都只看「結束了沒」。 */
  inflightSave: () => Promise<unknown> | null;
  /** 真的換版（vite-plugin-pwa 的 updateSW(true)：送 SKIP_WAITING，接手後重新載入）。 */
  swap: () => Promise<void>;
  /** 按「現在更新」暫存沒成功時，讓使用者知道再按一次。 */
  onApplyStashFailed: () => void;
  /** WO-171：暫存成功但換版丟出例外時，告訴使用者直接重新整理即可。 */
  onApplySwapFailed: () => void;
  setTimer: (listener: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

export interface UpdateFlowSnapshot {
  /** 提示是否顯示。 */
  visible: boolean;
  /** 「現在更新」處理中（防連點）。 */
  busy: boolean;
}

export interface UpdateFlow {
  /** 有新版待命（來自 registerSW 的 onNeedRefresh）。 */
  notifyNeedRefresh: () => void;
  /** 存檔成功或暫存成功後呼叫；若有待重試就再試一次。 */
  notifySaveSucceeded: () => void;
  dismiss: () => void;
  applyUpdate: () => Promise<void>;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => UpdateFlowSnapshot;
}

export function createUpdateFlow(getDeps: () => UpdateFlowDeps | null): UpdateFlow {
  let needRefresh = false;
  let dismissed = false;
  let shown = false;
  let retryPending = false;
  let trying = false;
  let applying: Promise<void> | null = null;
  /** 更新流程自己發起的暫存進行中；它的成功不算「存檔成功」事件，避免自己觸發自己。 */
  let ownStash = false;
  let snapshot: UpdateFlowSnapshot = { visible: false, busy: false };
  const listeners = new Set<() => void>();

  const publish = () => {
    const next = { visible: needRefresh && shown && !dismissed, busy: applying !== null };
    if (next.visible === snapshot.visible && next.busy === snapshot.busy) return;
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  /** inPlace：只有使用者親自按「現在更新」才在原處寫；發現新版前的自動暫存照舊走背景執行緒，不卡打字。 */
  const runStash = async (deps: UpdateFlowDeps, inPlace: boolean): Promise<boolean> => {
    ownStash = true;
    try {
      const outcome = await deps.stash({ inPlace });
      return outcome === 'ok' || outcome === 'none';
    } catch {
      return false;
    } finally {
      ownStash = false;
    }
  };

  /** 「現在更新」專用：暫存加上逾時，逾時當成沒成功（稿子沒確認暫存，就不換版）。 */
  const runStashWithTimeout = async (deps: UpdateFlowDeps): Promise<boolean> => {
    let handle: unknown;
    const timeout = new Promise<false>((resolve) => {
      handle = deps.setTimer(() => resolve(false), UPDATE_STASH_TIMEOUT_MS);
    });
    try {
      return await Promise.race([runStash(deps, true), timeout]);
    } finally {
      deps.clearTimer(handle);
    }
  };

  const tryPrompt = async (): Promise<void> => {
    if (!needRefresh || dismissed || shown || trying || applying) return;
    const deps = getDeps();
    if (!deps) {
      retryPending = true;
      return;
    }
    trying = true;
    try {
      const ok = await runStash(deps, false);
      retryPending = !ok;
      if (ok) shown = true;
    } finally {
      trying = false;
      publish();
    }
  };

  const waitInflightSave = async (deps: UpdateFlowDeps): Promise<void> => {
    const inflight = deps.inflightSave();
    if (!inflight) return;
    let handle: unknown;
    const timeout = new Promise<void>((resolve) => {
      handle = deps.setTimer(resolve, UPDATE_WAIT_SAVE_MS);
    });
    await Promise.race([inflight.then(() => undefined, () => undefined), timeout]);
    deps.clearTimer(handle);
  };

  const run = async (): Promise<void> => {
    const deps = getDeps();
    if (!deps) return;
    await waitInflightSave(deps);
    if (!(await runStashWithTimeout(deps))) {
      deps.onApplyStashFailed();
      return;
    }
    try {
      await deps.swap();
    } catch {
      deps.onApplySwapFailed();
    }
  };

  return {
    notifyNeedRefresh() {
      needRefresh = true;
      void tryPrompt();
    },
    notifySaveSucceeded() {
      if (ownStash || !retryPending) return;
      void tryPrompt();
    },
    dismiss() {
      dismissed = true;
      publish();
    },
    applyUpdate() {
      if (applying) return applying;
      const current = run()
        .catch(() => undefined)
        .finally(() => {
          applying = null;
          publish();
        });
      applying = current;
      publish();
      return current;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
  };
}

/** 全 App 共用的一份；main.tsx 通知有新版，SampleProvider 掛上暫存與存檔狀態。 */
let activeDeps: UpdateFlowDeps | null = null;
export const appUpdateFlow: UpdateFlow = createUpdateFlow(() => activeDeps);

/** SampleProvider 掛上／卸下；掛上時若已有待重試，補試一次。回傳卸下函式。 */
export function bindUpdateFlowDeps(deps: UpdateFlowDeps): () => void {
  activeDeps = deps;
  appUpdateFlow.notifySaveSucceeded();
  return () => {
    if (activeDeps === deps) activeDeps = null;
  };
}

/** main.tsx 把 registerSW 回傳的 updateSW 交進來；只有「現在更新」流程會用到。 */
let swapImpl: (() => Promise<void>) | null = null;
export function setUpdateSwap(swap: () => Promise<void>): void {
  swapImpl = swap;
}
export async function swapToNewVersion(): Promise<void> {
  if (swapImpl) await swapImpl();
}
