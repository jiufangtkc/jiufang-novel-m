import { describe, expect, it, vi } from 'vitest';
import {
  createInstallAppController,
  detectInstallGuide,
  isStandaloneDisplay,
  resolveInstallMode,
  type BeforeInstallPromptEventLike,
  type InstallEnvSignals,
} from './installApp';

function signals(overrides: Partial<InstallEnvSignals> = {}): InstallEnvSignals {
  return {
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    platform: 'Win32',
    maxTouchPoints: 0,
    isStandalone: false,
    ...overrides,
  };
}

function createPromptEvent(outcome: 'accepted' | 'dismissed'): {
  event: BeforeInstallPromptEventLike;
  preventDefault: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
} {
  const preventDefault = vi.fn();
  const prompt = vi.fn(async () => {});
  return {
    event: {
      preventDefault,
      prompt,
      userChoice: Promise.resolve({ outcome }),
    },
    preventDefault,
    prompt,
  };
}

describe('WO-169：isStandaloneDisplay', () => {
  it('display-mode: standalone 為 true 時判斷已安裝開啟', () => {
    expect(
      isStandaloneDisplay({
        matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }),
        navigatorStandalone: false,
      }),
    ).toBe(true);
  });

  it('iOS navigator.standalone 為 true 時判斷已安裝開啟', () => {
    expect(
      isStandaloneDisplay({
        matchMedia: () => ({ matches: false }),
        navigatorStandalone: true,
      }),
    ).toBe(true);
  });

  it('一般瀏覽器分頁回傳 false', () => {
    expect(
      isStandaloneDisplay({
        matchMedia: () => ({ matches: false }),
        navigatorStandalone: false,
      }),
    ).toBe(false);
  });
});

describe('WO-169：detectInstallGuide 裝置與瀏覽器判斷', () => {
  it('iPhone Safari 與 iPhone Chrome 共用 ios 圖解', () => {
    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    ).toBe('ios');

    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    ).toBe('ios');
  });

  it('iPad（含偽裝成 Mac 桌機的觸控瀏覽器）回傳 ios', () => {
    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
        platform: 'iPad',
        maxTouchPoints: 5,
      }),
    ).toBe('ios');

    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
      }),
    ).toBe('ios');
  });

  it('Mac Safari（非觸控）回傳 mac-safari，Mac Chrome/Edge 不誤判為 Safari', () => {
    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBe('mac-safari');

    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBeNull();

    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBeNull();
  });

  it('Windows / Mac / Linux / Android 版 Firefox 各自對應正確教學', () => {
    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0',
        platform: 'Win32',
        maxTouchPoints: 0,
      }),
    ).toBe('firefox-windows');

    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBe('firefox-desktop-other');

    expect(
      detectInstallGuide({
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
        platform: 'Linux x86_64',
        maxTouchPoints: 0,
      }),
    ).toBe('firefox-desktop-other');

    expect(
      detectInstallGuide({
        userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
        platform: 'Linux armv8l',
        maxTouchPoints: 5,
      }),
    ).toBe('firefox-android');
  });

  it('Windows/Android Chrome、Edge 及未知瀏覽器回傳 null（交由原生安裝事件判斷）', () => {
    expect(detectInstallGuide(signals())).toBeNull();
    expect(
      detectInstallGuide({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        platform: 'Linux armv8l',
        maxTouchPoints: 5,
      }),
    ).toBeNull();
    expect(
      detectInstallGuide({
        userAgent: 'CustomBrowser/1.0',
        platform: 'Unknown',
        maxTouchPoints: 0,
      }),
    ).toBeNull();
  });
});

describe('WO-169：createInstallAppController 狀態流轉', () => {
  it('無 beforeinstallprompt 且非教學瀏覽器時，按鈕隱藏（不讓使用者按了沒反應）', () => {
    const ctrl = createInstallAppController(() => signals());
    expect(ctrl.getSnapshot()).toEqual({
      visible: false,
      dismissed: false,
      installed: false,
      mode: 'unsupported',
      activeGuide: null,
    });
  });

  it('Chrome/Edge 收到 beforeinstallprompt 後顯示按鈕；按取消留著並出現小字；再按打開瀏覽器選單安裝說明', async () => {
    const ctrl = createInstallAppController(() => signals());
    const { event, preventDefault, prompt } = createPromptEvent('dismissed');

    ctrl.handleBeforeInstallPrompt(event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot()).toMatchObject({
      visible: true,
      dismissed: false,
      installed: false,
      mode: 'native',
      activeGuide: null,
    });

    const first = await ctrl.trigger();
    expect(first).toBe('dismissed');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot()).toMatchObject({
      visible: true,
      dismissed: true,
      installed: false,
      mode: 'native',
      activeGuide: null,
    });

    const second = await ctrl.trigger();
    expect(second).toBe('guide');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot()).toMatchObject({
      visible: true,
      dismissed: true,
      installed: false,
      mode: 'native',
      activeGuide: 'browser-menu',
    });

    ctrl.closeGuide();
    expect(ctrl.getSnapshot()).toMatchObject({
      visible: true,
      dismissed: true,
      activeGuide: null,
    });

    const third = await ctrl.trigger();
    expect(third).toBe('guide');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot().activeGuide).toBe('browser-menu');
  });

  it('打開瀏覽器選單說明後若收到 appinstalled，說明面板與按鈕及小字一起消失', async () => {
    const ctrl = createInstallAppController(() => signals());
    const { event } = createPromptEvent('dismissed');

    ctrl.handleBeforeInstallPrompt(event);
    await ctrl.trigger();
    await ctrl.trigger();
    expect(ctrl.getSnapshot().activeGuide).toBe('browser-menu');

    ctrl.handleAppInstalled();
    expect(ctrl.getSnapshot()).toEqual({
      visible: false,
      dismissed: false,
      installed: true,
      mode: 'standalone',
      activeGuide: null,
    });
  });

  it('原生 prompt() 丟出例外時不視為使用者取消，不顯示取消小字', async () => {
    const ctrl = createInstallAppController(() => signals());
    const event: BeforeInstallPromptEventLike = {
      preventDefault: vi.fn(),
      prompt: vi.fn(async () => {
        throw new Error('prompt failed');
      }),
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    };

    ctrl.handleBeforeInstallPrompt(event);
    const outcome = await ctrl.trigger();

    expect(outcome).toBe('failed');
    expect(ctrl.getSnapshot()).toEqual({
      visible: false,
      dismissed: false,
      installed: false,
      mode: 'unsupported',
      activeGuide: null,
    });
  });

  it('原生 userChoice 拒絕時不視為使用者取消，之後若再收到事件仍可恢復顯示', async () => {
    const ctrl = createInstallAppController(() => signals());
    const failedEvent: BeforeInstallPromptEventLike = {
      preventDefault: vi.fn(),
      prompt: vi.fn(async () => {}),
      get userChoice() {
        return Promise.reject(new Error('choice rejected'));
      },
    };

    ctrl.handleBeforeInstallPrompt(failedEvent);
    const outcome = await ctrl.trigger();

    expect(outcome).toBe('failed');
    expect(ctrl.getSnapshot()).toEqual({
      visible: false,
      dismissed: false,
      installed: false,
      mode: 'unsupported',
      activeGuide: null,
    });

    const fresh = createPromptEvent('accepted');
    ctrl.handleBeforeInstallPrompt(fresh.event);
    expect(ctrl.getSnapshot()).toMatchObject({
      visible: true,
      dismissed: false,
      mode: 'native',
    });
  });

  it('使用者在安裝視窗按安裝（accepted）後按鈕直接消失', async () => {
    const ctrl = createInstallAppController(() => signals());
    const { event, prompt } = createPromptEvent('accepted');

    ctrl.handleBeforeInstallPrompt(event);
    const outcome = await ctrl.trigger();

    expect(outcome).toBe('accepted');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot()).toEqual({
      visible: false,
      dismissed: false,
      installed: true,
      mode: 'standalone',
      activeGuide: null,
    });
  });

  it('取消後若瀏覽器透過選單完成安裝並觸發 appinstalled，按鈕與小字直接消失', async () => {
    const ctrl = createInstallAppController(() => signals());
    const { event } = createPromptEvent('dismissed');

    ctrl.handleBeforeInstallPrompt(event);
    await ctrl.trigger();
    expect(ctrl.getSnapshot().dismissed).toBe(true);

    ctrl.handleAppInstalled();
    expect(ctrl.getSnapshot()).toEqual({
      visible: false,
      dismissed: false,
      installed: true,
      mode: 'standalone',
      activeGuide: null,
    });
  });

  it('從桌面或主畫面圖示打開（standalone）時不顯示按鈕，即使收到事件也不顯示', () => {
    const ctrl = createInstallAppController(() => signals({ isStandalone: true }));
    const { event } = createPromptEvent('accepted');
    ctrl.handleBeforeInstallPrompt(event);
    expect(ctrl.getSnapshot()).toMatchObject({
      visible: false,
      mode: 'standalone',
    });
  });

  it('iPhone/Mac Safari/Firefox 按下按鈕打開對應教學面板，關閉後回到待機', async () => {
    const ctrl = createInstallAppController(() =>
      signals({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    );

    expect(ctrl.getSnapshot()).toMatchObject({
      visible: true,
      dismissed: false,
      mode: 'ios',
      activeGuide: null,
    });

    const outcome = await ctrl.trigger();
    expect(outcome).toBe('guide');
    expect(ctrl.getSnapshot().activeGuide).toBe('ios');

    ctrl.closeGuide();
    expect(ctrl.getSnapshot().activeGuide).toBeNull();
    expect(ctrl.getSnapshot().visible).toBe(true);
  });

  it('resolveInstallMode 的優先序：standalone > native/dismissed > guide > unsupported', () => {
    expect(
      resolveInstallMode({
        isStandalone: true,
        installed: false,
        hasNativePrompt: true,
        dismissed: false,
        guide: 'ios',
      }),
    ).toBe('standalone');

    expect(
      resolveInstallMode({
        isStandalone: false,
        installed: false,
        hasNativePrompt: false,
        dismissed: true,
        guide: null,
      }),
    ).toBe('native');
  });
});
