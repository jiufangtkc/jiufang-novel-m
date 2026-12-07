import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DAILY_WRITE_NO_OPENER } from '../copy/dailyWriteCopy';
import { HAND_OFF_TIMEOUT_MS, handOffToReceivePage, isReceivePath, type HandOffEnv } from './handOff';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function fakeEnv(over: Partial<HandOffEnv> = {}) {
  const log = { reloads: 0, updates: 0, flag: false, timers: [] as Array<{ fn: () => void; ms: number }> };
  let changed: (() => void) | null = null;
  const env: HandOffEnv = {
    pathname: '/from-daily-write',
    hasController: true,
    readFlag: () => log.flag,
    writeFlag: () => {
      log.flag = true;
    },
    reload: () => {
      log.reloads += 1;
    },
    requestUpdate: () => {
      log.updates += 1;
    },
    onceControllerChange: (listener) => {
      changed = listener;
    },
    setTimer: (fn, ms) => {
      log.timers.push({ fn, ms });
    },
    ...over,
  };
  return { env, log, fireControllerChange: () => changed?.() };
}

describe('WO-145 返工 3：升版後第一次傳送的交回', () => {
  it('只認接收路徑的三種寫法', () => {
    for (const path of ['/from-daily-write', '/from-daily-write/', '/from-daily-write.html']) {
      expect(isReceivePath(path), path).toBe(true);
    }
    for (const path of ['/', '/p/p-1/write', '/from-daily-write-x', '/x/from-daily-write']) {
      expect(isReceivePath(path), path).toBe(false);
    }
  });

  it('一般路徑：不介入、不重載，照常畫主畫面', () => {
    const { env, log } = fakeEnv({ pathname: '/p/p-1/write' });
    expect(handOffToReceivePage(env)).toBe(false);
    expect(log.reloads).toBe(0);
    expect(log.flag).toBe(false);
  });

  it('主程式被送到接收路徑、舊 SW 還在控制：不畫主畫面，等新版接手後只重載一次', () => {
    const { env, log, fireControllerChange } = fakeEnv();
    expect(handOffToReceivePage(env)).toBe(true);
    expect(log.updates).toBe(1);
    expect(log.reloads).toBe(0);
    fireControllerChange();
    fireControllerChange();
    expect(log.reloads).toBe(1);
    // 逾時保底也不會再多重載。
    log.timers[0]!.fn();
    expect(log.reloads).toBe(1);
    expect(log.timers[0]!.ms).toBe(HAND_OFF_TIMEOUT_MS);
  });

  it('等不到新版接手：逾時保底重載一次', () => {
    const { env, log } = fakeEnv();
    handOffToReceivePage(env);
    log.timers[0]!.fn();
    expect(log.reloads).toBe(1);
  });

  it('沒有 Service Worker 控制：直接重載一次', () => {
    const { env, log } = fakeEnv({ hasController: false });
    expect(handOffToReceivePage(env)).toBe(true);
    expect(log.reloads).toBe(1);
  });

  it('已交回過一次（旗標在）：不再重載，避免無限迴圈', () => {
    const { env, log } = fakeEnv({ readFlag: () => true });
    expect(handOffToReceivePage(env)).toBe(true);
    expect(log.reloads).toBe(0);
    expect(log.updates).toBe(0);
  });
});

describe('WO-145 返工 3：新版 Service Worker 與接收頁設定', () => {
  const viteConfig = read('vite.config.ts');

  it('清掉舊快取，接收路徑排除在導覽後備之外（WO-159：新版改成待命，不再立即接手）', () => {
    expect(viteConfig).not.toMatch(/skipWaiting:\s*true/);
    expect(viteConfig).toMatch(/clientsClaim:\s*true/);
    expect(viteConfig).toMatch(/cleanupOutdatedCaches:\s*true/);
    expect(viteConfig).toMatch(/navigateFallbackDenylist:[^\n]*from-daily-write/);
    // WO-150：globIgnores 另外排除了用不到的 sqlite 輔助檔與 1024 圖示；接收薄頁仍須排在其中。
    expect(viteConfig).toMatch(/globIgnores: \[[^\]]*'from-daily-write\.html'/);
  });

  it('主程式入口先交回再畫畫面；交回時不載入 App', () => {
    const main = read('src/main.tsx');
    expect(main).toContain('handOffToReceivePage(browserHandOffEnv())');
    expect(main).toMatch(/if \(handedOff\)[\s\S]*else[\s\S]*createRoot/);
  });

  it('薄接收頁沒有 opener 時明說下一步，不讓作家乾等', () => {
    const receive = read('src/receive/main.ts');
    expect(receive).toMatch(/else\s*\{[^}]*show\(DAILY_WRITE_NO_OPENER\)/);
    expect(DAILY_WRITE_NO_OPENER).toContain('再按一次傳送');
  });

  it('全站 /* 仍維持隔離標頭；例外只有接收路徑', () => {
    const headers = read('public/_headers');
    expect(headers).toMatch(/^\/\*\n\s+Cross-Origin-Opener-Policy: same-origin\n\s+Cross-Origin-Embedder-Policy: require-corp/m);
    const exceptionCount = (headers.match(/! Cross-Origin-Opener-Policy/g) ?? []).length;
    expect(exceptionCount).toBe(3);
  });
});
