import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { InstallAppGuide } from '../components/InstallAppGuide';
import {
  appInstallController,
  attachInstallAppWindowListeners,
  type InstallAppController,
  type InstallAppSnapshot,
  type InstallGuideKind,
  type InstallTriggerOutcome,
} from '../pwa/installApp';

export interface InstallAppContextValue extends InstallAppSnapshot {
  trigger: (origin?: HTMLElement | null) => Promise<InstallTriggerOutcome>;
  closeGuide: () => void;
}

interface InstallAppLayerContextValue {
  activeGuide: InstallGuideKind | null;
  returnFocusTo: HTMLElement | null;
  closeGuide: () => void;
}

const DEFAULT_SNAPSHOT: InstallAppSnapshot = {
  visible: false,
  dismissed: false,
  installed: false,
  mode: 'unsupported',
  activeGuide: null,
};

const InstallAppContext = createContext<InstallAppContextValue>({
  ...DEFAULT_SNAPSHOT,
  trigger: async () => 'none',
  closeGuide: () => {},
});

const InstallAppLayerContext = createContext<InstallAppLayerContextValue | null>(null);

/**
 * WO-169：App 層「安裝成 App」狀態與說明面板宿主。
 * - 首頁與設定頁共用同一份狀態（安裝視窗取消、安裝完成消失同步反映）。
 * - 說明面板渲染於 .app-shell 外層，避免被捲動或頁面層級遮擋。
 */
export function InstallAppProvider({
  children,
  controller = appInstallController,
}: {
  children: ReactNode;
  controller?: InstallAppController;
}) {
  const [returnFocusTo, setReturnFocusTo] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (controller !== appInstallController) return undefined;
    return attachInstallAppWindowListeners(undefined, controller);
  }, [controller]);

  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  const trigger = useCallback(
    async (origin?: HTMLElement | null): Promise<InstallTriggerOutcome> => {
      const fallbackFocus =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const focusTarget = origin ?? fallbackFocus;
      // 在 controller.trigger() 同步通知掛載面板之前先記下觸發按鈕，避免掛載時尚未取得焦點目標。
      setReturnFocusTo(focusTarget);
      const outcome = await controller.trigger();
      if (outcome !== 'guide') {
        setReturnFocusTo(null);
      }
      return outcome;
    },
    [controller],
  );

  const closeGuide = useCallback(() => {
    controller.closeGuide();
    setReturnFocusTo(null);
  }, [controller]);

  const publicValue = useMemo<InstallAppContextValue>(
    () => ({
      ...snapshot,
      trigger,
      closeGuide,
    }),
    [snapshot, trigger, closeGuide],
  );

  const layerValue = useMemo<InstallAppLayerContextValue>(
    () => ({
      activeGuide: snapshot.activeGuide,
      returnFocusTo,
      closeGuide,
    }),
    [snapshot.activeGuide, returnFocusTo, closeGuide],
  );

  return (
    <InstallAppContext.Provider value={publicValue}>
      <InstallAppLayerContext.Provider value={layerValue}>
        {children}
      </InstallAppLayerContext.Provider>
    </InstallAppContext.Provider>
  );
}

/** 掛在 .app-shell 外層的安裝說明面板圖層。 */
export function InstallAppLayer() {
  const layer = useContext(InstallAppLayerContext);
  if (!layer || !layer.activeGuide) return null;
  return (
    <InstallAppGuide
      kind={layer.activeGuide}
      returnFocusTo={layer.returnFocusTo}
      onClose={layer.closeGuide}
    />
  );
}

/** 取得目前「安裝成 App」按鈕顯示狀態與操作函式。 */
export function useInstallApp(): InstallAppContextValue {
  return useContext(InstallAppContext);
}
