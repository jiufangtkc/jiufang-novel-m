import { DAILY_WRITE_NO_OPENER, DAILY_WRITE_RECEIVED_PLACING, DAILY_WRITE_WAITING } from '../copy/dailyWriteCopy';
import { readReceiveDailyWrite } from '../state/dailyWriteLink';
import { createIndexedDbInbox } from './inbox';
import { createReceiver, readyMessage, readyTargets, type AckMessage } from './receiver';

/**
 * WO-145：薄接收頁入口（/from-daily-write）。
 * 刻意不用 React、不載入 sql.js／wasm、不跑主 App 的 registerSW。
 * 只做：送 ready → 收資料 → 寫獨立暫存 → 回 ack → 顯示「已收到…正在放進稿子…」→ 同源進主 App 去放進稿子。
 */

const statusEl = document.getElementById('status');
function show(text: string): void {
  if (statusEl) statusEl.textContent = text;
}
show(DAILY_WRITE_WAITING);

const selfOrigin = window.location.origin;
const opener: Window | null = window.opener;

const receiver = createReceiver({
  selfOrigin,
  inbox: createIndexedDbInbox(),
  now: () => Date.now(),
  isReceiveEnabled: () => readReceiveDailyWrite(),
  reply: (targetOrigin: string, message: AckMessage) => {
    // targetOrigin 是當次通過名單檢查的 event.origin，絕不用 *。
    opener?.postMessage(message, targetOrigin);
  },
  onUi: (ui) => {
    if (ui.kind === 'failed') {
      show(ui.message);
      return;
    }
    show(DAILY_WRITE_RECEIVED_PLACING);
    // 同源進主 App；網址只帶代號，不帶正文。
    window.setTimeout(() => {
      window.location.replace(`/?dailyWriteTransfer=${encodeURIComponent(ui.transferId)}`);
    }, 600);
  },
});

window.addEventListener('message', (event: MessageEvent) => {
  void receiver.handleMessage({ origin: event.origin, data: event.data });
});

// 就緒訊息是一般物件；只送給名單內的精確 origin。
if (opener) {
  for (const target of readyTargets(selfOrigin)) {
    try {
      opener.postMessage(readyMessage(), target);
    } catch {
      // 這個目標送不出去不影響其他目標。
    }
  }
} else {
  // 升版後第一次傳送若被舊快取攔下，連線已斷；明說下一步，不要讓作家乾等。
  show(DAILY_WRITE_NO_OPENER);
}
