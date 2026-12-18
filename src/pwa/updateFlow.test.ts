import { describe, expect, it } from 'vitest';
import { createUpdateFlow, UPDATE_STASH_TIMEOUT_MS, UPDATE_WAIT_SAVE_MS, type StashOutcome, type UpdateFlowDeps } from './updateFlow';

/** 可手動結束的 promise，用來驗證先後順序。 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface Harness {
  deps: UpdateFlowDeps;
  log: string[];
  stashQueue: Array<() => Promise<StashOutcome>>;
  inflight: { current: Promise<unknown> | null };
  timers: Array<{ listener: () => void; ms: number; cleared: boolean }>;
  /** 每次暫存收到的 inPlace 旗標。 */
  stashModes: boolean[];
}

function makeHarness(): Harness {
  const log: string[] = [];
  const stashQueue: Array<() => Promise<StashOutcome>> = [];
  const inflight: { current: Promise<unknown> | null } = { current: null };
  const timers: Harness['timers'] = [];
  const stashModes: boolean[] = [];
  const deps: UpdateFlowDeps = {
    stash: (options) => {
      log.push('stash');
      stashModes.push(options.inPlace);
      const next = stashQueue.shift();
      return next ? next() : Promise.resolve('ok');
    },
    inflightSave: () => inflight.current,
    swap: async () => {
      log.push('swap');
    },
    onApplyStashFailed: () => {
      log.push('apply-stash-failed');
    },
    onApplySwapFailed: () => {
      log.push('apply-swap-failed');
    },
    setTimer: (listener, ms) => {
      const entry = { listener, ms, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimer: (handle) => {
      (handle as { cleared: boolean }).cleared = true;
    },
  };
  return { deps, log, stashQueue, inflight, timers, stashModes };
}

describe('WO-159 更新提示流程：顯示條件', () => {
  it('有新版待命但暫存還沒成功時不顯示；暫存成功後才顯示', async () => {
    const h = makeHarness();
    const pending = deferred<StashOutcome>();
    h.stashQueue.push(() => pending.promise);
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    expect(flow.getSnapshot().visible).toBe(false);
    pending.resolve('ok');
    await flush();
    expect(flow.getSnapshot().visible).toBe(true);
  });

  it('暫存失敗、丟例外都不顯示、不呼叫換版', async () => {
    const h = makeHarness();
    h.stashQueue.push(() => Promise.resolve('failed'));
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    expect(flow.getSnapshot().visible).toBe(false);

    const h2 = makeHarness();
    h2.stashQueue.push(() => Promise.reject(new Error('寫入失敗（模擬）')));
    const flow2 = createUpdateFlow(() => h2.deps);
    flow2.notifyNeedRefresh();
    await flush();
    expect(flow2.getSnapshot().visible).toBe(false);
    expect(h.log).not.toContain('swap');
    expect(h2.log).not.toContain('swap');
  });

  it('暫存失敗後，下次存檔成功會再試一次，成功就顯示', async () => {
    const h = makeHarness();
    h.stashQueue.push(() => Promise.resolve('failed'));
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    expect(flow.getSnapshot().visible).toBe(false);
    expect(h.log.filter((x) => x === 'stash')).toHaveLength(1);

    flow.notifySaveSucceeded();
    await flush();
    expect(h.log.filter((x) => x === 'stash')).toHaveLength(2);
    expect(flow.getSnapshot().visible).toBe(true);
  });

  it('重試進行中又收到存檔成功，不會同時重試多次', async () => {
    const h = makeHarness();
    h.stashQueue.push(() => Promise.resolve('failed'));
    const slow = deferred<StashOutcome>();
    h.stashQueue.push(() => slow.promise);
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    flow.notifySaveSucceeded();
    flow.notifySaveSucceeded();
    flow.notifySaveSucceeded();
    await flush();
    expect(h.log.filter((x) => x === 'stash')).toHaveLength(2);
    slow.resolve('ok');
    await flush();
    expect(flow.getSnapshot().visible).toBe(true);
  });

  it('沒有待重試時，存檔成功不會觸發暫存（提示已顯示或從沒新版）', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifySaveSucceeded();
    await flush();
    expect(h.log).toEqual([]);
    flow.notifyNeedRefresh();
    await flush();
    flow.notifySaveSucceeded();
    await flush();
    expect(h.log.filter((x) => x === 'stash')).toHaveLength(1);
  });

  it('更新流程自己發起的暫存成功，不會當成「存檔成功」再觸發自己', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    // 模擬真實接線：暫存成功時會通知 notifySaveSucceeded
    h.deps.stash = async () => {
      h.log.push('stash');
      flow.notifySaveSucceeded();
      return 'failed';
    };
    flow.notifyNeedRefresh();
    await flush();
    expect(h.log.filter((x) => x === 'stash')).toHaveLength(1);
  });

  it('沒有開著稿子（none）視為暫存成功，照常提示', async () => {
    const h = makeHarness();
    h.stashQueue.push(() => Promise.resolve('none'));
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    expect(flow.getSnapshot().visible).toBe(true);
  });

  it('環境還沒掛上時先記待重試；掛上後下一次存檔成功才顯示', async () => {
    const h = makeHarness();
    let bound = false;
    const flow = createUpdateFlow(() => (bound ? h.deps : null));
    flow.notifyNeedRefresh();
    await flush();
    expect(flow.getSnapshot().visible).toBe(false);
    bound = true;
    flow.notifySaveSucceeded();
    await flush();
    expect(flow.getSnapshot().visible).toBe(true);
  });
});

describe('WO-159 更新提示流程：按 ×', () => {
  it('按 × 後提示消失，再來一次 onNeedRefresh 或存檔成功也不再顯示', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    expect(flow.getSnapshot().visible).toBe(true);
    flow.dismiss();
    expect(flow.getSnapshot().visible).toBe(false);
    flow.notifyNeedRefresh();
    flow.notifySaveSucceeded();
    await flush();
    expect(flow.getSnapshot().visible).toBe(false);
    expect(h.log).not.toContain('swap');
  });

  it('暫存失敗後按 ×，之後存檔成功也不再重試', async () => {
    const h = makeHarness();
    h.stashQueue.push(() => Promise.resolve('failed'));
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    flow.dismiss();
    flow.notifySaveSucceeded();
    await flush();
    expect(h.log.filter((x) => x === 'stash')).toHaveLength(1);
  });
});

describe('WO-159 更新提示流程：現在更新', () => {
  it('沒按就不呼叫換版（出現提示、存檔成功、再通知都不會）', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    flow.notifySaveSucceeded();
    flow.notifyNeedRefresh();
    await flush();
    expect(h.log).not.toContain('swap');
  });

  it('正在存檔時先等存完，再暫存，暫存成功才換版', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.log.length = 0;

    const save = deferred<void>();
    h.inflight.current = save.promise;
    const applying = flow.applyUpdate();
    await flush();
    expect(h.log).toEqual([]); // 存檔未結束：不暫存、不換版
    save.resolve();
    await applying;
    expect(h.log).toEqual(['stash', 'swap']);
  });

  it('進行中的存檔失敗（reject）也算結束，照樣往下走', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.log.length = 0;
    const save = deferred<void>();
    h.inflight.current = save.promise;
    const applying = flow.applyUpdate();
    save.reject(new Error('存檔失敗（模擬）'));
    await applying;
    expect(h.log).toEqual(['stash', 'swap']);
  });

  it('等存檔有上限：逾時視同存完，往下暫存與換版', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.log.length = 0;
    h.inflight.current = new Promise(() => undefined); // 永遠不結束
    const applying = flow.applyUpdate();
    await flush();
    expect(h.log).toEqual([]);
    const timer = h.timers.find((entry) => entry.ms === UPDATE_WAIT_SAVE_MS);
    expect(timer, '應有一個等存檔的逾時計時').toBeDefined();
    timer?.listener();
    await applying;
    expect(h.log).toEqual(['stash', 'swap']);
  });

  it('存檔先結束時，會清掉逾時計時', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.inflight.current = Promise.resolve();
    await flow.applyUpdate();
    const timer = h.timers.find((entry) => entry.ms === UPDATE_WAIT_SAVE_MS);
    expect(timer?.cleared).toBe(true);
  });

  it('暫存失敗：不換版、提示仍在、告知使用者再按一次，之後可再按', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.log.length = 0;
    h.stashQueue.push(() => Promise.resolve('failed'));
    await flow.applyUpdate();
    expect(h.log).toEqual(['stash', 'apply-stash-failed']);
    expect(flow.getSnapshot()).toEqual({ visible: true, busy: false });

    h.log.length = 0;
    await flow.applyUpdate();
    expect(h.log).toEqual(['stash', 'swap']);
  });

  it('暫存丟例外也不換版', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.log.length = 0;
    h.stashQueue.push(() => Promise.reject(new Error('寫入失敗（模擬）')));
    await flow.applyUpdate();
    expect(h.log).toEqual(['stash', 'apply-stash-failed']);
  });

  it('連按兩次只換一次，處理中 busy 為 true、結束後回 false', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.log.length = 0;
    const slow = deferred<StashOutcome>();
    h.stashQueue.push(() => slow.promise);
    const first = flow.applyUpdate();
    const second = flow.applyUpdate();
    expect(flow.getSnapshot().busy).toBe(true);
    slow.resolve('ok');
    await Promise.all([first, second]);
    expect(h.log.filter((x) => x === 'swap')).toHaveLength(1);
    expect(h.log.filter((x) => x === 'stash')).toHaveLength(1);
    expect(flow.getSnapshot().busy).toBe(false);
  });

  it('沒有開著稿子（none）時按現在更新，直接換版', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.log.length = 0;
    h.stashQueue.push(() => Promise.resolve('none'));
    await flow.applyUpdate();
    expect(h.log).toEqual(['stash', 'swap']);
  });

  it('換版丟例外不會讓畫面卡在處理中', async () => {
    const h = makeHarness();
    h.deps.swap = () => Promise.reject(new Error('換版失敗（模擬）'));
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    await flow.applyUpdate();
    expect(flow.getSnapshot()).toEqual({ visible: true, busy: false });
  });
});

describe('WO-159 背景切換不會換版', () => {
  it('流程模組沒有監聽 visibilitychange／focus／pageshow，也沒有在背景事件呼叫換版', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['updateFlow.ts', 'coldStartSwap.ts']) {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code, `${file} 不可監聽背景切換事件`).not.toMatch(/visibilitychange|['"]focus['"]|pageshow/);
    }
  });

  it('只通知有新版、存檔成功，從頭到尾沒有任何換版（沒按按鈕）', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    for (let i = 0; i < 3; i += 1) flow.notifySaveSucceeded();
    await flush();
    expect(h.log).not.toContain('swap');
  });
});

describe('WO-171 更新提示流程：卡住與失敗要有回饋', () => {
  it('按「現在更新」時暫存一直沒回：逾時後給暫存失敗提示、不換版、按鈕恢復可再按', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    h.stashQueue.push(() => new Promise<StashOutcome>(() => {})); // 永遠不回
    const applying = flow.applyUpdate();
    await flush();
    expect(flow.getSnapshot().busy).toBe(true);
    const timer = h.timers.find((t) => t.ms === UPDATE_STASH_TIMEOUT_MS);
    expect(timer).toBeDefined();
    timer!.listener();
    await applying;
    expect(h.log).toContain('apply-stash-failed');
    expect(h.log).not.toContain('swap');
    expect(flow.getSnapshot().busy).toBe(false);
    expect(flow.getSnapshot().visible).toBe(true);
  });

  it('暫存及時成功：逾時計時被清掉，照常換版', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    await flow.applyUpdate();
    expect(h.log.filter((x) => x === 'swap')).toHaveLength(1);
    expect(h.timers.filter((t) => t.ms === UPDATE_STASH_TIMEOUT_MS).every((t) => t.cleared)).toBe(true);
  });

  it('換版丟出例外：給「請重新整理」提示、按鈕恢復，不是靜默', async () => {
    const h = makeHarness();
    h.deps.swap = () => Promise.reject(new Error('換版失敗（模擬）'));
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    await flow.applyUpdate();
    expect(h.log).toContain('apply-swap-failed');
    expect(flow.getSnapshot().busy).toBe(false);
    expect(flow.getSnapshot().visible).toBe(true);
  });
});

describe('WO-171 第 1 輪：自動暫存走背景、按「現在更新」才原處寫', () => {
  it('發現新版前的自動暫存 inPlace=false；使用者按「現在更新」的暫存 inPlace=true', async () => {
    const h = makeHarness();
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    expect(h.stashModes).toEqual([false]);
    await flow.applyUpdate();
    expect(h.stashModes).toEqual([false, true]);
  });

  it('自動暫存失敗後待重試的那次，仍是背景模式', async () => {
    const h = makeHarness();
    h.stashQueue.push(() => Promise.resolve('failed'));
    const flow = createUpdateFlow(() => h.deps);
    flow.notifyNeedRefresh();
    await flush();
    flow.notifySaveSucceeded();
    await flush();
    expect(h.stashModes).toEqual([false, false]);
  });
});
