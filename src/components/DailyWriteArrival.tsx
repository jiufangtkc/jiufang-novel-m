import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { DAILY_WRITE_FAILED } from '../copy/dailyWriteCopy';
import { arrivalPath, takeArrival } from '../state/dailyWriteArrival';
import { useSample } from '../state/sampleStore';

/**
 * WO-145：日日寫的文章放進稿子後，只回「來自日日寫」的目錄（/p/{id}/write，不帶章 id），
 * 不走 manuscriptWritePath／resumeChapterId，所以不會自動打開某一章，也不改記住的閱讀位置。
 * 等稿子載入完成（deviceLoaded）才處理；結果一次有效，重新整理不會再導向。
 */
export function DailyWriteArrival() {
  const { state, actions, deviceLoaded } = useSample();
  const navigate = useNavigate();

  useEffect(() => {
    if (!deviceLoaded) return;
    const arrival = takeArrival();
    if (!arrival) return;
    if (!arrival.ok) {
      // 放進稿子失敗：留在原網址（帶傳送代號），只說明下一步；重新整理即重試。
      actions.toast(arrival.message);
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

  return null;
}
