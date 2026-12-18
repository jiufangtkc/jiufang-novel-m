import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { DAILY_WRITE_PLACE_RETRY, DAILY_WRITE_PLACING, DAILY_WRITE_WAITING } from './copy/dailyWriteCopy';
import { browserHandOffEnv, handOffToReceivePage } from './receive/handOff';
import { browserColdStartSwapEnv, swapWaitingOnColdStart } from './pwa/coldStartSwap';
import { initInstallAppEvents } from './pwa/installApp';
import { browserSwapAndReloadEnv, swapAndReload } from './pwa/swapAndReload';
import { browserUpdateCheckEnv, startUpdateCheck } from './pwa/updateCheck';
import { appUpdateFlow, setUpdateSwap } from './pwa/updateFlow';
import { initDeviceTheme } from './layout/deviceTheme';
import { createIndexedDbInbox } from './receive/inbox';
import {
  processDailyWriteTransfer,
  shouldClearTransferParam,
  stashArrival,
  transferIdFromSearch,
  type ProcessResult,
} from './state/dailyWriteArrival';
import './fonts/iansui.css';
import './styles/global.css';

// WO-101：先讀這個裝置的主題並掛到 <html data-theme>，再畫畫面。
initDeviceTheme();
// WO-169：在畫面渲染前先聽安裝事件，避免冷啟動期間漏接 beforeinstallprompt。
initInstallAppEvents();

// WO-159：新版只在背景待命，不自己接手；有新版時通知更新提示流程，由使用者按「現在更新」才換版。
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh: () => appUpdateFlow.notifyNeedRefresh(),
  // WO-171：桌面安裝版常駐不重開，切回前景／網路恢復時（有冷卻）溫和檢查一次新版。
  onRegisteredSW: (_swUrl, registration) => {
    if (registration) startUpdateCheck(browserUpdateCheckEnv(registration));
  },
  // 重新載入一律由我們的 swapAndReload 在使用者自己按「現在更新」時做。不傳的話，vite-plugin-pwa 會在
  // 「別的分頁換版」時讓這個分頁自己 reload，寫作中的分頁就被打斷；這裡什麼都不做，其他分頁換版後這頁留在舊畫面。
  onNeedReload: () => {},
});
// updateSW(true) 不一定會幫忙重新載入（瀏覽器自己偵測到的更新就不會），所以接手後由我們自己重新載入。
setUpdateSwap(() => swapAndReload(browserSwapAndReloadEnv(() => updateSW(true))));

const root = document.getElementById('root');
if (!root) throw new Error('找不到根節點');
const rootElement: HTMLElement = root;

// WO-145 返工：升版後第一次從日日寫傳送，舊快取可能把主程式送到接收路徑。
// 這時不畫主畫面，等新版 Service Worker 接手後重新載入，改取薄接收頁（最多一次）。
const handedOff = handOffToReceivePage(browserHandOffEnv());

/**
 * WO-145：薄接收頁收下日日寫的文章後，會以 /?dailyWriteTransfer=<代號> 進到這裡。
 * 在畫面載入稿子之前，先把暫存放進「來自日日寫」，結果記在這個分頁（一次有效），
 * 之後由 DailyWriteArrival 導向目錄並顯示短句。網址只帶代號，不帶正文。
 */
async function consumeDailyWriteTransfer(): Promise<void> {
  const transferId = transferIdFromSearch(window.location.search);
  if (!transferId) return;
  rootElement.textContent = DAILY_WRITE_PLACING;
  let result: ProcessResult | null = null;
  try {
    result = await processDailyWriteTransfer(transferId, createIndexedDbInbox());
    if (result.kind === 'done') stashArrival(result.arrival);
  } catch {
    // 連暫存都讀不到：代號留著，之後重新整理可再試。
    result = { kind: 'done', arrival: { projectId: null, ok: false, message: DAILY_WRITE_PLACE_RETRY } };
    stashArrival(result.arrival);
  }
  // 放進稿子失敗時保留網址上的代號（暫存仍是 pending），重新整理就是重試。
  if (shouldClearTransferParam(result)) window.history.replaceState(null, '', '/');
}

if (handedOff) {
  rootElement.textContent = DAILY_WRITE_WAITING;
} else {
  // WO-159：冷啟動時若已有待命的新版，先換上再畫畫面（出任何狀況都略過，照常畫）。
  void swapWaitingOnColdStart(browserColdStartSwapEnv()).then((reloading) => {
    if (reloading) return;
    void consumeDailyWriteTransfer().then(() => {
      rootElement.textContent = '';
      createRoot(rootElement).render(
        <StrictMode>
          <App />
        </StrictMode>,
      );
    });
  });
}
