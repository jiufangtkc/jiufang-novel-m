import { describe, expect, it } from 'vitest';
import { startUpdateCheck, UPDATE_CHECK_COOLDOWN_MS, type UpdateCheckEnv } from './updateCheck';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function makeEnv() {
  let now = 1_000_000;
  let wake: () => void = () => {};
  let stopped = false;
  const state = { updates: 0, behavior: 'ok' as 'ok' | 'reject' | 'throw' | 'hang' };
  const env: UpdateCheckEnv = {
    nowMs: () => now,
    update: () => {
      state.updates += 1;
      if (state.behavior === 'throw') throw new Error('同步失敗（模擬）');
      if (state.behavior === 'reject') return Promise.reject(new Error('離線（模擬）'));
      if (state.behavior === 'hang') return new Promise(() => {});
      return Promise.resolve();
    },
    listen: (onWake) => {
      wake = onWake;
      return () => {
        stopped = true;
      };
    },
  };
  return { env, state, advance: (ms: number) => (now += ms), wake: () => wake(), stopped: () => stopped };
}

describe('WO-171 主動檢查更新（冷卻節流）', () => {
  it('冷卻時間是 5～15 分鐘之間', () => {
    expect(UPDATE_CHECK_COOLDOWN_MS).toBeGreaterThanOrEqual(5 * 60_000);
    expect(UPDATE_CHECK_COOLDOWN_MS).toBeLessThanOrEqual(15 * 60_000);
  });

  it('註冊當下算剛檢查過：冷卻內切回前景不呼叫 update', () => {
    const t = makeEnv();
    startUpdateCheck(t.env);
    t.advance(UPDATE_CHECK_COOLDOWN_MS - 1);
    t.wake();
    expect(t.state.updates).toBe(0);
  });

  it('超過冷卻才呼叫一次；冷卻內再喚醒（前景＋網路恢復）不重複；再過冷卻又可檢查', async () => {
    const t = makeEnv();
    startUpdateCheck(t.env);
    t.advance(UPDATE_CHECK_COOLDOWN_MS);
    t.wake();
    await flush();
    expect(t.state.updates).toBe(1);
    t.advance(1000);
    t.wake();
    expect(t.state.updates).toBe(1);
    t.advance(UPDATE_CHECK_COOLDOWN_MS);
    t.wake();
    expect(t.state.updates).toBe(2);
  });

  it('update 失敗（拒絕或同步丟例外）靜默：不丟出、之後冷卻過了仍可再檢查', async () => {
    const t = makeEnv();
    startUpdateCheck(t.env);
    t.state.behavior = 'reject';
    t.advance(UPDATE_CHECK_COOLDOWN_MS);
    expect(() => t.wake()).not.toThrow();
    await flush();
    t.state.behavior = 'throw';
    t.advance(UPDATE_CHECK_COOLDOWN_MS);
    expect(() => t.wake()).not.toThrow();
    await flush();
    t.state.behavior = 'ok';
    t.advance(UPDATE_CHECK_COOLDOWN_MS);
    t.wake();
    expect(t.state.updates).toBe(3);
  });

  it('上一次檢查還沒結束就不重複送出', () => {
    const t = makeEnv();
    startUpdateCheck(t.env);
    t.state.behavior = 'hang';
    t.advance(UPDATE_CHECK_COOLDOWN_MS);
    t.wake();
    t.advance(UPDATE_CHECK_COOLDOWN_MS);
    t.wake();
    expect(t.state.updates).toBe(1);
  });

  it('回傳的停止函式會取消監聽', () => {
    const t = makeEnv();
    startUpdateCheck(t.env)();
    expect(t.stopped()).toBe(true);
  });
});
