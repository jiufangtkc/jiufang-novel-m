/**
 * WO-169：「安裝成 App」按鈕與各瀏覽器安裝說明面板文案。
 * 字句逐字依 2026-12-16《字句定稿.md》（已定案）放置，不可自行改寫或加句號。
 */

import type { InstallGuideKind } from '../pwa/installApp';

export const INSTALL_APP_LABEL = '安裝成 App';
export const INSTALL_APP_DISMISSED_HINT = '也可以從瀏覽器選單安裝';
export const HOME_SECONDARY_SEPARATOR = '｜';

export const INSTALL_APP_GUIDE_TITLE = '安裝成 App';
export const INSTALL_APP_GUIDE_CONFIRM = '知道了';
export const INSTALL_APP_GUIDE_CLOSE_ARIA = '關閉安裝說明';
export const INSTALL_GUIDE_REMINDER_PREFIX = '提醒：';

export type InstallGuideStepIcon = 'share' | 'add-home' | 'check' | 'web-app' | 'menu' | 'info';

export interface InstallGuideStep {
  icon: InstallGuideStepIcon;
  text: string;
  note?: string;
}

export interface InstallGuideContent {
  title: string;
  steps: readonly InstallGuideStep[];
  numbered: boolean;
  reminder?: {
    prefix: string;
    body: string;
  };
}

const GUIDE_CONTENT: Record<InstallGuideKind, InstallGuideContent> = {
  ios: {
    title: INSTALL_APP_GUIDE_TITLE,
    numbered: true,
    steps: [
      {
        icon: 'share',
        text: '點「分享」，如果沒看到「分享」，先點網址列旁的「⋯」',
      },
      {
        icon: 'add-home',
        text: '點「加入主畫面」',
      },
      {
        icon: 'check',
        text: '點「加入」',
        note: '如果看到「打開為網頁 App」，請保持打開。',
      },
    ],
    reminder: {
      prefix: INSTALL_GUIDE_REMINDER_PREFIX,
      body: '主畫面上的 App 和 Safari 裡的稿子是分開存的。要搬稿子，先在原本那邊點「另存專案」，再到另一邊開啟那個檔案。',
    },
  },
  'firefox-windows': {
    title: INSTALL_APP_GUIDE_TITLE,
    numbered: false,
    steps: [
      {
        icon: 'web-app',
        text: '按網址列的「網頁應用程式」按鈕',
      },
    ],
  },
  'firefox-desktop-other': {
    title: INSTALL_APP_GUIDE_TITLE,
    numbered: false,
    steps: [
      {
        icon: 'info',
        text: 'Firefox 在 Mac 和 Linux 上不能把網站裝成 App，可以改用 Chrome 或 Edge。',
      },
    ],
  },
  'firefox-android': {
    title: INSTALL_APP_GUIDE_TITLE,
    numbered: false,
    steps: [
      {
        icon: 'menu',
        text: '點選單，再點「加到主畫面」',
      },
    ],
  },
  'mac-safari': {
    title: INSTALL_APP_GUIDE_TITLE,
    numbered: false,
    steps: [
      {
        icon: 'share',
        text: '按工具列的「分享」，再選「加入 Dock 中」。也可以從螢幕上方的「檔案」選單選「加入 Dock 中」。',
      },
    ],
    reminder: {
      prefix: INSTALL_GUIDE_REMINDER_PREFIX,
      body: 'Dock 上的 App 和 Safari 裡的稿子是分開存的。要搬稿子，先在原本那邊按「另存專案」，再到另一邊開啟那個檔案。',
    },
  },
  'browser-menu': {
    title: INSTALL_APP_GUIDE_TITLE,
    numbered: false,
    steps: [
      {
        icon: 'menu',
        text: INSTALL_APP_DISMISSED_HINT,
      },
    ],
  },
};

export function getInstallGuideContent(kind: InstallGuideKind): InstallGuideContent {
  return GUIDE_CONTENT[kind];
}
