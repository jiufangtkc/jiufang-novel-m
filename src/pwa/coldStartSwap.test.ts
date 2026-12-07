import { describe, expect, it } from 'vitest';
import {
  COLD_SWAP_COOLDOWN_MS,
  COLD_SWAP_TIMEOUT_MS,
  swapWaitingOnColdStart,
  type ColdStartSwapEnv,
} from './coldStartSwap';

interface Fake {
  env: ColdStartSwapEnv;
  log: string[];
  fire: () => void;
  timers: Array<{ listener: () => void; ms: number }>;
  flag: { value: number | null };
}

function makeFake(overrides: Partial<ColdStartSwapEnv> = {}, waiting: boolean | 'throw' | 'hang' = true): Fake {
  const log: string[] = [];
  const timers: Fake['timers'] = [];
  const flag: Fake['flag'] = { value: null };
  let changeListener: (() => void) | null = null;
  const env: ColdStartSwapEnv = {
    pathname: '/',
    search: '',
    nowMs: () => 1_000_000,
    readFlag: () => flag.value,
    writeFlag: (atMs) => {
      flag.value = atMs;
      log.push('write-flag');
    },
    findWaiting: () => {
      log.push('find-waiting');
      if (waiting === 'throw') return Promise.reject(new Error('取不到（模擬）'));
      if (waiting === 'hang') return new Promise(() => undefined);
      return Promise.resolve(waiting ? () => log.push('skip-waiting') : null);
    },
    onceControllerChange: (listener) => {
      changeListener = listener;
    },
    reload: () => {
      log.push('reload');
    },
    setTimer: (listener, ms) => {
      const entry = { listener, ms };
      timers.push(entry);
      return entry;
    },
    clearTimer: () => undefined,
    ...overrides,
  };
  return { env, log, fire: () => changeListener?.(), timers, flag };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('WO-159 冷啟動換新版', () => {
  it('有等待版：送 SKIP_WAITING、接手後重新載入一次，並通知呼叫端不要畫畫面', async () => {
    const f = makeFake();
    const result = swapWaitingOnColdStart(f.env);
    await flush();
    expect(f.log).toEqual(['find-waiting', 'write-flag', 'skip-waiting']);
    f.fire();
    expect(await result).toBe(true);
    expect(f.log.filter((x) => x === 'reload')).toHaveLength(1);
  });

  it('沒有等待版：略過、不寫旗標、不重載', async () => {
    const f = makeFake({}, false);
    expect(await swapWaitingOnColdStart(f.env)).toBe(false);
    expect(f.log).toEqual(['find-waiting']);
  });

  it('剛換過版（旗標在冷卻時間內）不再做', async () => {
    const f = makeFake();
    f.flag.value = 1_000_000 - (COLD_SWAP_COOLDOWN_MS - 1000);
    expect(await swapWaitingOnColdStart(f.env)).toBe(false);
    expect(f.log).toEqual([]);
  });

  it('旗標是很久以前的（同一分頁後來又有新版）可以再做一次', async () => {
    const f = makeFake();
    f.flag.value = 1_000_000 - COLD_SWAP_COOLDOWN_MS - 1;
    const result = swapWaitingOnColdStart(f.env);
    await flush();
    f.fire();
    expect(await result).toBe(true);
  });

  it('接收路徑不做', async () => {
    for (const pathname of ['/from-daily-write', '/from-daily-write.html', '/from-daily-write/']) {
      const f = makeFake({ pathname });
      expect(await swapWaitingOnColdStart(f.env)).toBe(false);
      expect(f.log).toEqual([]);
    }
  });

  it('帶 dailyWriteTransfer 參數不做', async () => {
    const f = makeFake({ search: '?dailyWriteTransfer=abc123' });
    expect(await swapWaitingOnColdStart(f.env)).toBe(false);
    expect(f.log).toEqual([]);
  });

  it('取不到 registration（丟例外）→ 略過，不擋畫面', async () => {
    const f = makeFake({}, 'throw');
    expect(await swapWaitingOnColdStart(f.env)).toBe(false);
    expect(f.log).not.toContain('reload');
  });

  it('找等待版逾時 → 略過，不擋畫面', async () => {
    const f = makeFake({}, 'hang');
    const result = swapWaitingOnColdStart(f.env);
    await flush();
    const timer = f.timers.find((entry) => entry.ms === COLD_SWAP_TIMEOUT_MS);
    expect(timer, '應有逾時計時').toBeDefined();
    timer?.listener();
    expect(await result).toBe(false);
    expect(f.log).not.toContain('reload');
  });

  it('送出 SKIP_WAITING 後一直等不到接手 → 逾時略過，不重載', async () => {
    const f = makeFake();
    const result = swapWaitingOnColdStart(f.env);
    await flush();
    f.timers[0]?.listener();
    expect(await result).toBe(false);
    expect(f.log).not.toContain('reload');
  });

  it('讀旗標丟例外也不會讓 App 打不開', async () => {
    const f = makeFake({
      readFlag: () => {
        throw new Error('讀不到（模擬）');
      },
    });
    expect(await swapWaitingOnColdStart(f.env)).toBe(false);
  });
});
