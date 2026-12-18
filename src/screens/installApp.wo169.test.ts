import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import {
  InstallAppGuide,
  installGuideTabTarget,
  resolveInstallGuidePresentation,
} from '../components/InstallAppGuide';
import {
  HOME_SECONDARY_SEPARATOR,
  INSTALL_APP_DISMISSED_HINT,
  INSTALL_APP_GUIDE_CLOSE_ARIA,
  INSTALL_APP_GUIDE_CONFIRM,
  INSTALL_APP_GUIDE_TITLE,
  INSTALL_APP_LABEL,
  getInstallGuideContent,
} from '../copy/installAppCopy';
import { LayoutProvider, type LayoutMode } from '../layout';
import type { DeviceKind } from '../layout/inputMode';
import {
  createInstallAppController,
  type BeforeInstallPromptEventLike,
  type InstallAppController,
  type InstallEnvSignals,
  type InstallGuideKind,
} from '../pwa/installApp';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { HomeScreen } from './HomeScreen';
import { InstallAppLayer, InstallAppProvider } from './InstallAppHost';
import { SettingsScreen } from './SettingsScreen';
import { Workspace } from './Workspace';

const MODES: LayoutMode[] = ['phone-portrait', 'phone-landscape', 'medium', 'wide'];

function makeSignals(overrides: Partial<InstallEnvSignals> = {}): InstallEnvSignals {
  return {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5,
    isStandalone: false,
    ...overrides,
  };
}

function renderHome(controller: InstallAppController, mode: LayoutMode = 'phone-portrait'): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        { initialMode: mode },
        createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          createElement(InstallAppProvider, {
            controller,
            children: createElement(HomeScreen),
          }),
        ),
      ),
    ),
  );
}

function renderSettings(controller: InstallAppController, mode: LayoutMode = 'phone-portrait'): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        { initialMode: mode },
        createElement(
          MemoryRouter,
          { initialEntries: ['/p/fog/settings'] },
          createElement(InstallAppProvider, {
            controller,
            children: createElement(
              Routes,
              null,
              createElement(Route, {
                path: '/p/:projectId',
                element: createElement(Workspace),
                children: [
                  createElement(Route, { path: 'settings', element: createElement(SettingsScreen) }),
                ],
              }),
            ),
          }),
        ),
      ),
    ),
  );
}

function renderGuide(
  kind: InstallGuideKind,
  mode: LayoutMode,
  deviceKind?: DeviceKind,
): string {
  return renderToStaticMarkup(
    createElement(
      LayoutProvider,
      { initialMode: mode, initialDeviceKind: deviceKind },
      createElement(InstallAppGuide, { kind, onClose: () => {} }),
    ),
  );
}

function renderHomeWithLayer(controller: InstallAppController, mode: LayoutMode = 'wide'): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        { initialMode: mode, initialDeviceKind: 'computer' },
        createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          createElement(InstallAppProvider, {
            controller,
            children: createElement(
              'div',
              null,
              createElement(HomeScreen),
              createElement(InstallAppLayer),
            ),
          }),
        ),
      ),
    ),
  );
}

function renderSettingsWithLayer(controller: InstallAppController, mode: LayoutMode = 'wide'): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        { initialMode: mode, initialDeviceKind: 'computer' },
        createElement(
          MemoryRouter,
          { initialEntries: ['/p/fog/settings'] },
          createElement(InstallAppProvider, {
            controller,
            children: createElement(
              'div',
              null,
              createElement(
                Routes,
                null,
                createElement(Route, {
                  path: '/p/:projectId',
                  element: createElement(Workspace),
                  children: [
                    createElement(Route, { path: 'settings', element: createElement(SettingsScreen) }),
                  ],
                }),
              ),
              createElement(InstallAppLayer),
            ),
          }),
        ),
      ),
    ),
  );
}

describe('WO-169：字句定稿逐字對照', () => {
  it('按鈕、分隔符、取消後小字、面板按鈕完全符合定稿', () => {
    expect(INSTALL_APP_LABEL).toBe('安裝成 App');
    expect(INSTALL_APP_DISMISSED_HINT).toBe('也可以從瀏覽器選單安裝');
    expect(INSTALL_APP_DISMISSED_HINT).not.toContain('瀏覽器的選單');
    expect(INSTALL_APP_DISMISSED_HINT.endsWith('。')).toBe(false);
    expect(HOME_SECONDARY_SEPARATOR).toBe('｜');
    expect(INSTALL_APP_GUIDE_TITLE).toBe('安裝成 App');
    expect(INSTALL_APP_GUIDE_CONFIRM).toBe('知道了');
    expect(INSTALL_APP_GUIDE_CLOSE_ARIA).toBe('關閉安裝說明');
  });

  it('五種說明面板字句逐字一致且無簡體／中國用語', () => {
    const ios = getInstallGuideContent('ios');
    expect(ios.steps.map((s) => s.text)).toEqual([
      '點「分享」，如果沒看到「分享」，先點網址列旁的「⋯」',
      '點「加入主畫面」',
      '點「加入」',
    ]);
    expect(ios.steps[2]?.note).toBe('如果看到「打開為網頁 App」，請保持打開。');
    expect(`${ios.reminder?.prefix}${ios.reminder?.body}`).toBe(
      '提醒：主畫面上的 App 和 Safari 裡的稿子是分開存的。要搬稿子，先在原本那邊點「另存專案」，再到另一邊開啟那個檔案。',
    );

    expect(getInstallGuideContent('firefox-windows').steps[0]?.text).toBe(
      '按網址列的「網頁應用程式」按鈕',
    );
    expect(getInstallGuideContent('firefox-desktop-other').steps[0]?.text).toBe(
      'Firefox 在 Mac 和 Linux 上不能把網站裝成 App，可以改用 Chrome 或 Edge。',
    );
    expect(getInstallGuideContent('firefox-android').steps[0]?.text).toBe(
      '點選單，再點「加到主畫面」',
    );

    const macSafari = getInstallGuideContent('mac-safari');
    expect(macSafari.steps[0]?.text).toBe(
      '按工具列的「分享」，再選「加入 Dock 中」。也可以從螢幕上方的「檔案」選單選「加入 Dock 中」。',
    );
    expect(`${macSafari.reminder?.prefix}${macSafari.reminder?.body}`).toBe(
      '提醒：Dock 上的 App 和 Safari 裡的稿子是分開存的。要搬稿子，先在原本那邊按「另存專案」，再到另一邊開啟那個檔案。',
    );

    const browserMenu = getInstallGuideContent('browser-menu');
    expect(browserMenu.title).toBe('安裝成 App');
    expect(browserMenu.numbered).toBe(false);
    expect(browserMenu.steps.map((s) => s.text)).toEqual(['也可以從瀏覽器選單安裝']);
    expect(browserMenu.reminder).toBeUndefined();

    const copySource = readFileSync(new URL('../copy/installAppCopy.ts', import.meta.url), 'utf8');
    for (const forbidden of ['默认', '软件', '视频', '点击', '设置', '菜单']) {
      expect(copySource).not.toContain(forbidden);
    }
  });
});

describe('WO-169：設定頁「關於」區位置與狀態', () => {
  it.each(MODES)('%s：安裝鈕位於「再看一次歡迎導覽」與「贊助九方思想貓」之間，平常無小字', (mode) => {
    const ctrl = createInstallAppController(() => makeSignals());
    const html = renderSettings(ctrl, mode);

    const welcomeIdx = html.indexOf('data-testid="about-welcome-link"');
    const installIdx = html.indexOf('data-testid="about-install-button"');
    const sponsorIdx = html.indexOf('data-testid="about-sponsor-link"');

    expect(welcomeIdx).toBeGreaterThanOrEqual(0);
    expect(installIdx).toBeGreaterThan(welcomeIdx);
    expect(sponsorIdx).toBeGreaterThan(installIdx);

    const btnMatch = html.match(/<button\b[^>]*data-testid="about-install-button"[^>]*>[\s\S]*?<\/button>/);
    expect(btnMatch).not.toBeNull();
    expect(btnMatch![0]).toContain('<strong>安裝成 App</strong>');
    expect(btnMatch![0]).not.toContain('<small');
  });

  it('取消原生安裝後顯示小字；安裝完成或 standalone 時不顯示該列', async () => {
    const ctrl = createInstallAppController(() =>
      makeSignals({
        userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
      }),
    );
    const promptEvent: BeforeInstallPromptEventLike = {
      preventDefault: () => {},
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    };
    ctrl.handleBeforeInstallPrompt(promptEvent);
    await ctrl.trigger();

    const dismissedHtml = renderSettings(ctrl);
    expect(dismissedHtml).toContain('data-testid="about-install-button"');
    expect(dismissedHtml).toContain('也可以從瀏覽器選單安裝');

    ctrl.handleAppInstalled();
    const installedHtml = renderSettings(ctrl);
    expect(installedHtml).not.toContain('data-testid="about-install-button"');
    expect(installedHtml).not.toContain('也可以從瀏覽器選單安裝');
  });
});

describe('WO-169：首頁小字連結與排法', () => {
  it('「安裝成 App」與「或從文字檔匯入」並排在同一容器，中間以「｜」隔開，兩顆主按鈕維持不變', () => {
    const ctrl = createInstallAppController(() => makeSignals());
    const html = renderHome(ctrl);

    const footerMatch = html.match(/<footer class="home-actions"[^>]*>[\s\S]*?<\/footer>/);
    expect(footerMatch).not.toBeNull();
    const footer = footerMatch![0];

    expect(footer).toContain('class="button primary"');
    expect(footer).toContain('class="button secondary"');
    expect(footer).toContain('class="home-secondary-links"');
    expect(footer).toContain('data-testid="import-text-file"');
    expect(footer).toContain('>｜</span>');
    expect(footer).toContain('data-testid="home-install-app"');
    expect(footer).toContain('>安裝成 App</button>');
    expect(footer).not.toContain('data-testid="home-install-hint"');
  });

  it('取消原生安裝後首頁顯示整列置中小字；standalone 時不顯示「安裝成 App」與「｜」', async () => {
    const ctrl = createInstallAppController(() =>
      makeSignals({
        userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
      }),
    );
    ctrl.handleBeforeInstallPrompt({
      preventDefault: () => {},
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    await ctrl.trigger();

    const dismissedHtml = renderHome(ctrl);
    expect(dismissedHtml).toContain('data-testid="home-install-app"');
    expect(dismissedHtml).toContain('data-testid="home-install-hint"');
    expect(dismissedHtml).toContain('也可以從瀏覽器選單安裝');

    const standaloneCtrl = createInstallAppController(() => makeSignals({ isStandalone: true }));
    const standaloneHtml = renderHome(standaloneCtrl);
    expect(standaloneHtml).not.toContain('data-testid="home-install-app"');
    expect(standaloneHtml).not.toContain('>｜</span>');
  });

  it('Chrome/Edge 取消後再按，首頁與設定頁皆保持小字並打開瀏覽器選單安裝說明', async () => {
    const ctrl = createInstallAppController(() =>
      makeSignals({
        userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
      }),
    );
    ctrl.handleBeforeInstallPrompt({
      preventDefault: () => {},
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    expect(await ctrl.trigger()).toBe('dismissed');
    expect(await ctrl.trigger()).toBe('guide');

    const homeHtml = renderHomeWithLayer(ctrl);
    expect(homeHtml).toContain('data-testid="home-install-app"');
    expect(homeHtml).toContain('data-testid="home-install-hint"');
    expect(homeHtml).toContain('data-testid="install-guide-dialog"');
    expect(homeHtml).toContain('data-guide-kind="browser-menu"');
    expect(homeHtml).toContain('也可以從瀏覽器選單安裝');

    const settingsHtml = renderSettingsWithLayer(ctrl);
    expect(settingsHtml).toContain('data-testid="about-install-button"');
    expect(settingsHtml).toContain('data-testid="about-install-hint"');
    expect(settingsHtml).toContain('data-testid="install-guide-dialog"');
    expect(settingsHtml).toContain('data-guide-kind="browser-menu"');
  });

  it('原生安裝呼叫失敗時，首頁與設定頁不顯示取消後小字', async () => {
    const ctrl = createInstallAppController(() =>
      makeSignals({
        userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
      }),
    );
    ctrl.handleBeforeInstallPrompt({
      preventDefault: () => {},
      prompt: async () => {
        throw new Error('prompt failed');
      },
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    expect(await ctrl.trigger()).toBe('failed');

    const homeHtml = renderHome(ctrl);
    expect(homeHtml).not.toContain('data-testid="home-install-hint"');
    expect(homeHtml).not.toContain('也可以從瀏覽器選單安裝');

    const settingsHtml = renderSettings(ctrl);
    expect(settingsHtml).not.toContain('data-testid="about-install-hint"');
    expect(settingsHtml).not.toContain('也可以從瀏覽器選單安裝');
  });
});

describe('WO-169：說明面板版型、圖示與鍵盤焦點', () => {
  it('手機直放／橫放為底部面板（sheet），平板／電腦即使窄視窗或矮視窗仍為置中小視窗（dialog）', () => {
    const portrait = renderGuide('ios', 'phone-portrait', 'phone');
    expect(portrait).toContain('data-presentation="sheet"');
    expect(portrait).not.toContain('data-landscape-split="true"');

    const landscape = renderGuide('ios', 'phone-landscape', 'phone');
    expect(landscape).toContain('data-presentation="sheet"');
    expect(landscape).toContain('data-landscape-split="true"');

    const landscapeNoReminder = renderGuide('browser-menu', 'phone-landscape', 'phone');
    expect(landscapeNoReminder).toContain('data-presentation="sheet"');
    expect(landscapeNoReminder).not.toContain('data-landscape-split="true"');

    const ipadSplitView = renderGuide('ios', 'phone-portrait', 'tablet');
    expect(ipadSplitView).toContain('data-presentation="dialog"');
    expect(ipadSplitView).not.toContain('data-landscape-split="true"');

    const tabletLandscape = renderGuide('ios', 'phone-landscape', 'tablet');
    expect(tabletLandscape).toContain('data-presentation="dialog"');
    expect(tabletLandscape).not.toContain('data-landscape-split="true"');

    const computerNarrow = renderGuide('mac-safari', 'phone-portrait', 'computer');
    expect(computerNarrow).toContain('data-presentation="dialog"');
    expect(computerNarrow).not.toContain('data-landscape-split="true"');

    const computerShortLandscape = renderGuide('mac-safari', 'phone-landscape', 'computer');
    expect(computerShortLandscape).toContain('data-presentation="dialog"');
    expect(computerShortLandscape).not.toContain('data-landscape-split="true"');

    const medium = renderGuide('ios', 'medium', 'tablet');
    expect(medium).toContain('data-presentation="dialog"');

    const wide = renderGuide('mac-safari', 'wide', 'computer');
    expect(wide).toContain('data-presentation="dialog"');
  });

  it('deviceKind 為 unknown 時仍能區分手機與平板／電腦窄視窗', () => {
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: true,
        kind: 'mac-safari',
      }),
    ).toBe('dialog');
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: true,
        kind: 'firefox-windows',
      }),
    ).toBe('dialog');
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: true,
        kind: 'ios',
        fallbackSignals: {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
          platform: 'MacIntel',
          maxTouchPoints: 5,
          screenShortEdge: 820,
        },
      }),
    ).toBe('dialog');
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: true,
        kind: 'browser-menu',
        fallbackSignals: {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
          platform: 'Win32',
          maxTouchPoints: 0,
          screenShortEdge: 1080,
        },
      }),
    ).toBe('dialog');
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: false,
        kind: 'ios',
        fallbackSignals: {
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Safari/604.1',
          platform: 'iPhone',
          maxTouchPoints: 5,
          screenShortEdge: 390,
        },
      }),
    ).toBe('sheet');
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: true,
        kind: 'browser-menu',
        fallbackSignals: {
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Tablet) Chrome/131.0.0.0 Safari/537.36',
          platform: 'Linux armv8l',
          maxTouchPoints: 5,
          screenShortEdge: 800,
        },
      }),
    ).toBe('dialog');
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: true,
        kind: 'browser-menu',
        fallbackSignals: {
          userAgent: 'CustomBrowser/1.0',
          platform: 'Unknown',
          maxTouchPoints: 0,
          screenShortEdge: 768,
        },
      }),
    ).toBe('dialog');
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: false,
        kind: 'browser-menu',
        fallbackSignals: {
          userAgent: 'CustomBrowser/1.0',
          platform: 'Unknown',
          maxTouchPoints: 0,
          screenShortEdge: 390,
        },
      }),
    ).toBe('sheet');
    expect(
      resolveInstallGuidePresentation({
        deviceKind: 'unknown',
        isPhoneLayout: true,
        kind: 'browser-menu',
        fallbackSignals: null,
      }),
    ).toBe('sheet');
  });

  it('每一步都有內嵌 SVG 示意圖示，無外部圖片，且底鈕為「知道了」、右上為關閉鈕', () => {
    for (const kind of [
      'ios',
      'firefox-windows',
      'firefox-desktop-other',
      'firefox-android',
      'mac-safari',
      'browser-menu',
    ] as const) {
      const html = renderGuide(kind, 'phone-portrait', 'phone');
      expect(html).toContain('data-testid="install-guide-close"');
      expect(html).toContain('data-testid="install-guide-confirm"');
      expect(html).toContain('>知道了</button>');
      expect(html).toContain('<svg');
      expect(html).toContain('aria-hidden="true"');
      expect(html).not.toContain('<img');
    }
  });

  it('InstallAppHost 在呼叫 controller.trigger() 之前先記下返回焦點目標', () => {
    const hostSource = readFileSync(new URL('./InstallAppHost.tsx', import.meta.url), 'utf8');
    const setFocusIdx = hostSource.indexOf('setReturnFocusTo(focusTarget)');
    const triggerIdx = hostSource.indexOf('await controller.trigger()');
    expect(setFocusIdx).toBeGreaterThanOrEqual(0);
    expect(triggerIdx).toBeGreaterThan(setFocusIdx);
  });

  it('Tab 在面板內繞圈計算正確', () => {
    expect(installGuideTabTarget(2, 1, false)).toBe(0);
    expect(installGuideTabTarget(2, 0, true)).toBe(1);
    expect(installGuideTabTarget(2, 0, false)).toBeNull();
    expect(installGuideTabTarget(2, -1, false)).toBe(0);
    expect(installGuideTabTarget(0, -1, false)).toBeNull();
  });

  it('樣式規則保持觸控至少 44px 且兩連結留有間距', () => {
    const css = readFileSync(new URL('../styles/global.css', import.meta.url), 'utf8');
    expect(css).toContain('.home-import-link {');
    expect(css).toContain('.home-install-link {');
    expect(css).toMatch(/\.home-install-link \{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px/);
    expect(css).toMatch(/\.about-install-row \{[^}]*min-height:\s*64px/);
  });
});
