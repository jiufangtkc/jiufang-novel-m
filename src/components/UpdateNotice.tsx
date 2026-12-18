import { useSyncExternalStore } from 'react';
import {
  UPDATE_NOTICE_APPLY,
  UPDATE_NOTICE_BUSY,
  UPDATE_NOTICE_CLOSE_ARIA,
  UPDATE_NOTICE_CLOSE_LABEL,
  UPDATE_NOTICE_TEXT,
} from '../copy/userFacing';
import { appUpdateFlow } from '../pwa/updateFlow';
import { useSample } from '../state/sampleStore';
import './updateNotice.css';

/** 按鈕不搶正文焦點（鍵盤不收、游標不掉）：比照 SymbolBar，擋掉 pointerdown／mousedown 的預設動作。 */
function keepFocus(event: { preventDefault: () => void }) {
  event.preventDefault();
}

/**
 * WO-159：新版待命、稿子已暫存後，在 .toast 的位置顯示。
 * 不是對話框：沒有遮罩、不 focus()、不會自己消失；只有按 × 或「現在更新」才有動作。
 */
export function UpdateNotice() {
  const flow = useSyncExternalStore(appUpdateFlow.subscribe, appUpdateFlow.getSnapshot);
  const { state } = useSample();
  if (!flow.visible) return null;
  return (
    <div
      className={`toast update-notice${state.toast ? ' has-toast' : ''}`}
      role="status"
      aria-live="polite"
      data-testid="update-notice"
    >
      <span className="update-notice-text">{UPDATE_NOTICE_TEXT}</span>
      <button
        type="button"
        className="button primary"
        data-testid="update-notice-apply"
        aria-busy={flow.busy ? 'true' : 'false'}
        disabled={flow.busy}
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={() => void appUpdateFlow.applyUpdate()}
      >
        {flow.busy ? UPDATE_NOTICE_BUSY : UPDATE_NOTICE_APPLY}
      </button>
      <button
        type="button"
        className="button secondary"
        aria-label={UPDATE_NOTICE_CLOSE_ARIA}
        data-testid="update-notice-close"
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={() => appUpdateFlow.dismiss()}
      >
        {UPDATE_NOTICE_CLOSE_LABEL}
      </button>
    </div>
  );
}
