import { describe, expect, it } from 'vitest';
import { SWAP_TIMEOUT_MESSAGE, SWAP_WAIT_TAKEOVER_MS, swapAndReload, type SwapAndReloadEnv } from './swapAndReload';

function makeEnv() {
  const calls: string[] = [];
  const changeListeners: Array<() => void> = [];
  const timerListeners: Array<() => void> = [];
  let timerMs = 0;
  const env: SwapAndReloadEnv = {
    requestSwap: async () => {
      calls.push('swap');
    },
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
    /** 觸發最新註冊的逾時計時（每次嘗試各有一個）。 */
    fireTimer: () => timerListeners[timerListeners.length - 1]?.(),
    timerMs: () => timerMs,
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('WO-159：現在更新換版後自己重新載入', () => {
  it('先送出換版要求，新版接手後重新載入一次', async () => {
    const t = makeEnv();
    const done = swapAndReload(t.env);
    await flush();
    expect(t.calls).toEqual(['swap']);
    t.fireChange();
    await done;
    expect(t.calls).toEqual(['swap', 'reload']);
  });

  it('接手事件來了又逾時，只重新載入一次', async () => {
    const t = makeEnv();
    const done = swapAndReload(t.env);
    await flush();
    t.fireChange();
    t.fireTimer();
    await done;
    expect(t.calls.filter((item) => item === 'reload')).toHaveLength(1);
  });

  it('沒有接手事件之前不會重新載入，promise 也保持未完成（更新流程維持忙碌）', async () => {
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
    expect(finished).toBe(true);
  });

  it('等不到接手：逾時不重新載入，promise 以錯誤結束（按鈕可恢復）', async () => {
    const t = makeEnv();
    const done = swapAndReload(t.env);
    await flush();
    expect(t.timerMs()).toBe(SWAP_WAIT_TAKEOVER_MS);
    t.fireTimer();
    await expect(done).rejects.toThrow(SWAP_TIMEOUT_MESSAGE);
    expect(t.calls).toEqual(['swap']);
  });

  it('逾時之後接手事件才來：仍重新載入一次（那是我們自己要求的換版）', async () => {
    const t = makeEnv();
    const done = swapAndReload(t.env);
    await flush();
    t.fireTimer();
    await expect(done).rejects.toThrow(SWAP_TIMEOUT_MESSAGE);
    t.fireChange();
    t.fireChange();
    expect(t.calls).toEqual(['swap', 'reload']);
  });

  it('換版要求失敗：promise 失敗、不重新載入；之後的逾時與接手事件（可能是別的分頁）也不重載', async () => {
    const t = makeEnv();
    t.env.requestSwap = () => Promise.reject(new Error('換版失敗（模擬）'));
    await expect(swapAndReload(t.env)).rejects.toThrow('換版失敗');
    t.fireTimer();
    t.fireChange();
    expect(t.calls).not.toContain('reload');
  });

  it('逾時後再按一次，之後接手時同一次接手只重新載入一次', async () => {
    const t = makeEnv();
    const first = swapAndReload(t.env);
    await flush();
    t.fireTimer();
    await expect(first).rejects.toThrow(SWAP_TIMEOUT_MESSAGE);
    const second = swapAndReload(t.env); // 按鈕恢復後再按一次
    await flush();
    expect(t.calls).toEqual(['swap', 'swap']);
    t.fireChange(); // 兩次嘗試的監聽器都會被呼叫
    await second;
    expect(t.calls.filter((item) => item === 'reload')).toHaveLength(1);
  });

  it('逾時後再按一次，第二次的換版要求失敗：之後接手不重新載入', async () => {
    const t = makeEnv();
    const first = swapAndReload(t.env);
    await flush();
    t.fireTimer();
    await expect(first).rejects.toThrow(SWAP_TIMEOUT_MESSAGE);
    t.env.requestSwap = () => Promise.reject(new Error('換版失敗（模擬）'));
    await expect(swapAndReload(t.env)).rejects.toThrow('換版失敗');
    t.fireChange();
    expect(t.calls).not.toContain('reload');
  });
});
