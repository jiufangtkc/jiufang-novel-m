import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  DAILY_WRITE_FAILED,
  DAILY_WRITE_NOTICE_DISMISS,
  DAILY_WRITE_RETRY_BUTTON,
} from '../copy/dailyWriteCopy';
import { arrivalPath, takeArrival, type DailyWriteArrival as Arrival } from '../state/dailyWriteArrival';
import { useSample } from '../state/sampleStore';

/**
 * WO-145：日日寫的文章放進稿子後，只回「來自日日寫」的目錄（/p/{id}/write，不帶章 id），
 * 不走 manuscriptWritePath／resumeChapterId，所以不會自動打開某一章，也不改記住的閱讀位置。
 * 等稿子載入完成（deviceLoaded）才處理；結果一次有效，重新整理不會再導向。
 *
 * WO-180：失敗與「接收開關關閉」改用一直留著的提示條（一般提示會自己消失、沒有按鈕）。
 * - 放進稿子失敗：文章還在暫存、網址帶著傳送代號，按「再試一次」重新載入就會再放一次。
 * - 接收開關關閉：沒有收下也沒有放進稿子，只說明、不給重試。
 */
export function DailyWriteArrival() {
  const { state, actions, deviceLoaded } = useSample();
  const navigate = useNavigate();
  const [notice, setNotice] = useState<Arrival | null>(null);

  useEffect(() => {
    if (!deviceLoaded) return;
    const arrival = takeArrival();
    if (!arrival) return;
    if (!arrival.ok) {
      // 留在原網址，只說明下一步。
      setNotice(arrival);
      return;
    }
    const present = arrival.projectId !== null && state.projects.some((project) => project.id === arrival.projectId);
    if (arrival.projectId !== null && !present) {
      navigate('/', { replace: true });
      actions.toast(DAILY_WRITE_FAILED);
      return;
    }
    navigate(arrivalPath(arrival), { replace: true });
    actions.toast(arrival.message);
    // 只在稿子載入完成時處理一次；state／actions 的後續變動不重跑（結果已被取走）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceLoaded]);

  if (!notice) return null;
  return (
    <div className="daily-write-notice" role="alert" data-testid="daily-write-notice">
      <p>{notice.message}</p>
      <div className="daily-write-notice-actions">
        {notice.blocked ? null : (
          <button
            type="button"
            className="button primary"
            data-testid="daily-write-retry"
            onClick={() => window.location.reload()}
          >
            {DAILY_WRITE_RETRY_BUTTON}
          </button>
        )}
        <button
          type="button"
          className="button secondary"
          data-testid="daily-write-notice-dismiss"
          onClick={() => setNotice(null)}
        >
          {DAILY_WRITE_NOTICE_DISMISS}
        </button>
      </div>
    </div>
  );
}
