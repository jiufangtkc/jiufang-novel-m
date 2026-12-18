/**
 * WO-169：「安裝成 App」裝置／瀏覽器判斷與原生安裝流程控制（純邏輯，可注入環境依賴）。
 *
 * 規則：
 * - 已從桌面或主畫面圖示打開（display-mode: standalone 或 iOS navigator.standalone）時不顯示按鈕。
 * - 瀏覽器提供 beforeinstallprompt 時攔截並保留一次性事件；點擊時呼叫 prompt()。
 * - 取消後按鈕留著並顯示提示小字，再次點擊改為打開從瀏覽器選單安裝的說明面板。
 * - 原生安裝視窗呼叫失敗（prompt() 或 userChoice 丟出例外）時不視為使用者取消，不顯示取消後小字。
 * - appinstalled 或 userChoice 回報 accepted 後，按鈕直接消失且不顯示提示。
 * - iPhone／iPad（含偽裝成 Mac 的觸控裝置）、Mac Safari、Windows／Mac／Linux／Android Firefox 各自對應定稿教學。
 * - 「已取消」僅記於本次開啟期間的記憶體狀態，絕不寫入稿子資料庫或任何存檔資料。
 */

export type DetectedInstallGuideKind =
  | 'ios'
  | 'mac-safari'
  | 'firefox-windows'
  | 'firefox-desktop-other'
  | 'firefox-android';

export type InstallGuideKind = DetectedInstallGuideKind | 'browser-menu';

export type InstallMode = 'standalone' | 'native' | DetectedInstallGuideKind | 'unsupported';

export interface BeforeInstallPromptEventLike {
  preventDefault(): void;
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface InstallEnvSignals {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  isStandalone: boolean;
}

export interface InstallAppSnapshot {
  visible: boolean;
  dismissed: boolean;
  installed: boolean;
  mode: InstallMode;
  activeGuide: InstallGuideKind | null;
}

export type InstallTriggerOutcome =
  | 'accepted'
  | 'dismissed'
  | 'guide'
  | 'failed'
  | 'none';

export interface StandaloneEnvLike {
  matchMedia?: ((query: string) => { matches: boolean }) | undefined;
  navigatorStandalone?: boolean | undefined;
}

/** 判斷目前是否已從桌面或主畫面圖示打開。 */
export function isStandaloneDisplay(env: StandaloneEnvLike): boolean {
  try {
    if (env.matchMedia?.('(display-mode: standalone)')?.matches === true) {
      return true;
    }
  } catch {
    // 忽略不支援 matchMedia 的環境
  }
  return Boolean(env.navigatorStandalone);
}

/** 安全讀取瀏覽器環境訊號；非瀏覽器環境回傳空預設。 */
export function readBrowserInstallSignals(
  win: (Partial<Window> & { navigator?: Partial<Navigator> & { standalone?: boolean } }) | undefined =
    typeof window === 'undefined' ? undefined : (window as Window & { navigator: Navigator & { standalone?: boolean } }),
): InstallEnvSignals {
  if (!win) {
    return {
      userAgent: '',
      platform: '',
      maxTouchPoints: 0,
      isStandalone: false,
    };
  }
  const nav = win.navigator;
  return {
    userAgent: typeof nav?.userAgent === 'string' ? nav.userAgent : '',
    platform: typeof nav?.platform === 'string' ? nav.platform : '',
    maxTouchPoints: typeof nav?.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    isStandalone: isStandaloneDisplay({
      matchMedia: typeof win.matchMedia === 'function' ? win.matchMedia.bind(win) : undefined,
      navigatorStandalone: nav?.standalone,
    }),
  };
}

const OTHER_MAC_BROWSER_PATTERN =
  /Chrome|Chromium|CriOS|Edg|EdgA|EdgiOS|OPR|Opera|Firefox|FxiOS|Vivaldi|Brave|SamsungBrowser/i;

/** 判斷不支援原生 beforeinstallprompt 的裝置／瀏覽器應對應哪一種手動安裝教學。 */
export function detectInstallGuide(
  signals: Pick<InstallEnvSignals, 'userAgent' | 'platform' | 'maxTouchPoints'>,
): DetectedInstallGuideKind | null {
  const ua = signals.userAgent;
  const platform = signals.platform;
  const maxTouchPoints = signals.maxTouchPoints;

  // 1. iPhone / iPad / iPod（含 iPadOS 偽裝成 Mac 桌機的 UA）— iOS Chrome 與 Safari 共用同一份步驟。
  const isIosDevice = /iPhone|iPad|iPod/i.test(ua);
  const isIpadDesktopMode =
    (/Macintosh|MacIntel/i.test(platform) || /Macintosh/i.test(ua)) && maxTouchPoints > 1;
  if (isIosDevice || isIpadDesktopMode) {
    return 'ios';
  }

  // 2. Firefox（已排除 iOS 上的 FxiOS，FxiOS 仍受 iOS 限制只能走 iOS 加入主畫面流程？注意 iOS 判斷在先，若為 iPhone/iPad 已回傳 'ios'）
  if (/Firefox\//i.test(ua)) {
    if (/Android/i.test(ua)) {
      return 'firefox-android';
    }
    if (/Windows/i.test(ua) || /^Win/i.test(platform)) {
      return 'firefox-windows';
    }
    return 'firefox-desktop-other';
  }

  // 3. Mac Safari（已排除觸控 iPad）
  const isMac = /Macintosh|Mac OS X/i.test(ua) || /Mac/i.test(platform);
  if (isMac && /Safari\//i.test(ua) && !OTHER_MAC_BROWSER_PATTERN.test(ua)) {
    return 'mac-safari';
  }

  return null;
}

export function resolveInstallMode(input: {
  isStandalone: boolean;
  installed: boolean;
  hasNativePrompt: boolean;
  dismissed: boolean;
  guide: DetectedInstallGuideKind | null;
}): InstallMode {
  if (input.isStandalone || input.installed) {
    return 'standalone';
  }
  if (input.hasNativePrompt || input.dismissed) {
    return 'native';
  }
  if (input.guide !== null) {
    return input.guide;
  }
  return 'unsupported';
}

export interface InstallAppController {
  handleBeforeInstallPrompt: (event: BeforeInstallPromptEventLike) => void;
  handleAppInstalled: () => void;
  handleStandaloneChange: (standalone: boolean) => void;
  trigger: () => Promise<InstallTriggerOutcome>;
  closeGuide: () => void;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => InstallAppSnapshot;
}

export function createInstallAppController(
  getSignals: () => InstallEnvSignals = () => readBrowserInstallSignals(),
): InstallAppController {
  let deferredPrompt: BeforeInstallPromptEventLike | null = null;
  let dismissed = false;
  let installed = false;
  let prompting = false;
  let activeGuide: InstallGuideKind | null = null;
  let standaloneOverride: boolean | null = null;
  const listeners = new Set<() => void>();

  const computeSnapshot = (): InstallAppSnapshot => {
    const signals = getSignals();
    const isStandalone = standaloneOverride ?? signals.isStandalone;
    const guide = detectInstallGuide(signals);
    const mode = resolveInstallMode({
      isStandalone,
      installed,
      hasNativePrompt: deferredPrompt !== null,
      dismissed,
      guide,
    });
    const visible = mode !== 'standalone' && mode !== 'unsupported';
    return {
      visible,
      dismissed: visible && dismissed,
      installed,
      mode,
      activeGuide: visible ? activeGuide : null,
    };
  };

  let snapshot = computeSnapshot();

  const publish = () => {
    const next = computeSnapshot();
    if (
      next.visible === snapshot.visible &&
      next.dismissed === snapshot.dismissed &&
      next.installed === snapshot.installed &&
      next.mode === snapshot.mode &&
      next.activeGuide === snapshot.activeGuide
    ) {
      return;
    }
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  const handleBeforeInstallPrompt = (event: BeforeInstallPromptEventLike) => {
    event.preventDefault();
    const signals = getSignals();
    const isStandalone = standaloneOverride ?? signals.isStandalone;
    if (isStandalone || installed) return;
    deferredPrompt = event;
    publish();
  };

  const handleAppInstalled = () => {
    installed = true;
    deferredPrompt = null;
    dismissed = false;
    activeGuide = null;
    publish();
  };

  const handleStandaloneChange = (standalone: boolean) => {
    standaloneOverride = standalone;
    if (standalone) {
      activeGuide = null;
    }
    publish();
  };

  const closeGuide = () => {
    if (activeGuide === null) return;
    activeGuide = null;
    publish();
  };

  const trigger = async (): Promise<InstallTriggerOutcome> => {
    const signals = getSignals();
    const isStandalone = standaloneOverride ?? signals.isStandalone;
    if (isStandalone || installed) return 'none';

    if (deferredPrompt) {
      if (prompting) return 'none';
      const promptEvent = deferredPrompt;
      // 瀏覽器的 beforeinstallprompt 事件只能呼叫一次，先清空再等待使用者選擇。
      deferredPrompt = null;
      prompting = true;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice?.outcome === 'accepted') {
          installed = true;
          dismissed = false;
          activeGuide = null;
          publish();
          return 'accepted';
        }
        if (choice?.outcome === 'dismissed') {
          dismissed = true;
          publish();
          return 'dismissed';
        }
        publish();
        return 'failed';
      } catch {
        // 原生安裝視窗呼叫失敗時不可當成使用者取消，避免誤顯示取消提示小字。
        publish();
        return 'failed';
      } finally {
        prompting = false;
      }
    }

    if (dismissed) {
      activeGuide = 'browser-menu';
      publish();
      return 'guide';
    }

    const guide = detectInstallGuide(signals);
    if (guide !== null) {
      activeGuide = guide;
      publish();
      return 'guide';
    }

    return 'none';
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const getSnapshot = () => {
    const latest = computeSnapshot();
    if (
      latest.visible !== snapshot.visible ||
      latest.dismissed !== snapshot.dismissed ||
      latest.installed !== snapshot.installed ||
      latest.mode !== snapshot.mode ||
      latest.activeGuide !== snapshot.activeGuide
    ) {
      snapshot = latest;
    }
    return snapshot;
  };

  return {
    handleBeforeInstallPrompt,
    handleAppInstalled,
    handleStandaloneChange,
    trigger,
    closeGuide,
    subscribe,
    getSnapshot,
  };
}

export const appInstallController = createInstallAppController();

const boundWindows = new WeakSet<object>();

export function attachInstallAppWindowListeners(
  win: Window | undefined = typeof window === 'undefined' ? undefined : window,
  controller: InstallAppController = appInstallController,
): () => void {
  if (!win || boundWindows.has(win)) return () => {};
  boundWindows.add(win);

  const onBeforeInstallPrompt = (event: Event) => {
    const candidate = event as unknown as Partial<BeforeInstallPromptEventLike>;
    if (typeof candidate.preventDefault === 'function' && typeof candidate.prompt === 'function') {
      controller.handleBeforeInstallPrompt(candidate as BeforeInstallPromptEventLike);
    }
  };

  const onAppInstalled = () => {
    controller.handleAppInstalled();
  };

  win.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  win.addEventListener('appinstalled', onAppInstalled);

  const mediaQuery =
    typeof win.matchMedia === 'function' ? win.matchMedia('(display-mode: standalone)') : null;
  const onMediaChange = (event: MediaQueryListEvent) => {
    controller.handleStandaloneChange(event.matches);
  };
  mediaQuery?.addEventListener?.('change', onMediaChange);

  return () => {
    win.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    win.removeEventListener('appinstalled', onAppInstalled);
    mediaQuery?.removeEventListener?.('change', onMediaChange);
    boundWindows.delete(win);
  };
}

/** 盡早註冊瀏覽器安裝事件，避免冷啟動非同步流程期間漏接 beforeinstallprompt。 */
export function initInstallAppEvents(): void {
  attachInstallAppWindowListeners();
}
