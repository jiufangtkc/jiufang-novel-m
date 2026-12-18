import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserSwapAndReloadEnv, SWAP_FALLBACK_RELOAD_MS, swapAndReload, type SwapAndReloadEnv } from './swapAndReload';

function makeEnv() {
  const calls: string[] = [];
  const changeListeners: Array<() => void> = [];
  const timerListeners: Array<() => void> = [];
  let timerMs = 0;
  const env: SwapAndReloadEnv = {
    requestSwap: async () => {
      calls.push('swap');
    },
    hasWaiting: async () => true,
    onceControllerChange: (listener) => {
      changeListeners.push(listener);
    },
    reload: () => {
      calls.push('reload');
    },
    setTimer: (listener, ms) => {
      timerListeners.push(listener);
      timerMs = ms;
    },
  };
  return {
    env,
    calls,
    /** 同一次接手事件：所有嘗試留下的監聽器都會被呼叫。 */
    fireChange: () => changeListeners.forEach((listener) => listener()),
    /** 觸發最新註冊的保險計時（每次嘗試各有一個）。 */
    fireTimer: () => timerListeners[timerListeners.length - 1]?.(),
    timerMs: () => timerMs,
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const reloadCount = (calls: string[]) => calls.filter((item) => item === 'reload').length;

describe('WO-164：現在更新換版後一定重新載入', () => {
  it('有等待中的新版：先送換版要求，接手前不重載、promise 未完成，接手後重新載入一次', async () => {
    const t = makeEnv();
    let finished = false;
    const done = swapAndReload(t.env).then(() => {
      finished = true;
    });
    await flush();
    expect(t.calls).toEqual(['swap']);
    expect(finished).toBe(false);
    t.fireChange();
    await done;
    expect(t.calls).toEqual(['swap', 'reload']);
  });

  it('新版已被別的分頁換上（沒有等待中的新版）：不送換版要求，直接重新載入', async () => {
    const t = makeEnv();
    t.env.hasWaiting = async () => false;
    await swapAndReload(t.env);
    expect(t.calls).toEqual(['reload']);
  });

  it('送出後超過保險時間還沒接手：重新載入，promise 完成', async () => {
    const t = makeEnv();
    const done = swapAndReload(t.env);
    await flush();
    expect(t.timerMs()).toBe(SWAP_FALLBACK_RELOAD_MS);
    expect(t.calls).toEqual(['swap']);
    t.fireTimer();
    await done;
    expect(t.calls).toEqual(['swap', 'reload']);
  });

  it('接手事件與保險計時都來了：只重新載入一次', async () => {
    const t = makeEnv();
    const done = swapAndReload(t.env);
    await flush();
    t.fireChange();
    t.fireTimer();
    t.fireChange();
    await done;
    expect(reloadCount(t.calls)).toBe(1);
  });

  it('換版要求失敗：保險計時一到仍重新載入，不卡住', async () => {
    const t = makeEnv();
    t.env.requestSwap = () => Promise.reject(new Error('換版失敗（模擬）'));
    const done = swapAndReload(t.env);
    await flush();
    expect(t.calls).not.toContain('reload');
    t.fireTimer();
    await done;
    expect(t.calls).toEqual(['reload']);
  });

  it('查詢等待中的新版丟例外：當作有，照常送換版要求', async () => {
    const t = makeEnv();
    t.env.hasWaiting = () => Promise.reject(new Error('查詢失敗（模擬）'));
    const done = swapAndReload(t.env);
    await flush();
    expect(t.calls).toEqual(['swap']);
    t.fireChange();
    await done;
    expect(t.calls).toEqual(['swap', 'reload']);
  });

  it('連按兩次：只有最新一次會重新載入', async () => {
    const t = makeEnv();
    let firstDone = false;
    void swapAndReload(t.env).then(() => {
      firstDone = true;
    });
    await flush();
    const second = swapAndReload(t.env);
    await flush();
    expect(t.calls).toEqual(['swap', 'swap']);
    t.fireChange(); // 兩次嘗試的監聽器都會被呼叫
    await second;
    expect(reloadCount(t.calls)).toBe(1);
    await flush();
    expect(firstDone).toBe(false); // 第一次嘗試已作廢
    expect(reloadCount(t.calls)).toBe(1);
  });
});

describe('WO-171：直接對等待中的新版送 SKIP_WAITING', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubServiceWorker(registration: unknown) {
    const listeners: Array<() => void> = [];
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: async () => registration,
        addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
      },
    });
    return listeners;
  }

  it('有 waiting：postMessage SKIP_WAITING，再呼叫 updateSW；controllerchange 後才重載', async () => {
    const posted: unknown[] = [];
    const listeners = stubServiceWorker({ waiting: { postMessage: (m: unknown) => posted.push(m) } });
    let updateSWCalls = 0;
    const base = browserSwapAndReloadEnv(async () => {
      updateSWCalls += 1;
    });
    const reloads: string[] = [];
    const env = { ...base, reload: () => reloads.push('reload'), setTimer: () => 0 };
    const done = swapAndReload(env);
    await flush();
    expect(posted).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(updateSWCalls).toBe(1);
    expect(reloads).toEqual([]);
    listeners.forEach((l) => l());
    await done;
    expect(reloads).toEqual(['reload']);
  });

  it('沒有 waiting（已被換上）：不送換版要求，直接重載一次', async () => {
    stubServiceWorker({ waiting: null });
    let updateSWCalls = 0;
    const base = browserSwapAndReloadEnv(async () => {
      updateSWCalls += 1;
    });
    const reloads: string[] = [];
    await swapAndReload({ ...base, reload: () => reloads.push('reload'), setTimer: () => 0 });
    expect(updateSWCalls).toBe(0);
    expect(reloads).toEqual(['reload']);
  });
});
