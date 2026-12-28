import {
  DAILY_WRITE_PLACE_RETRY,
  DAILY_WRITE_PLACE_RETRY_NO_SPACE,
  DAILY_WRITE_RECEIVE_OFF,
  dailyWriteArrivalToast,
} from '../copy/dailyWriteCopy';
import { applyDailyWriteWorks, type ApplyOutcome } from '../db/dailyWriteApply';
import { readReceiveDailyWrite } from './dailyWriteLink';
import type { InboxRecord, InboxStore } from '../receive/inbox';

/**
 * WO-145：主 App 消化日日寫暫存。
 * 薄接收頁把文章存進獨立暫存後，以 /?dailyWriteTransfer=<代號> 進到主 App；
 * 這裡把暫存放進「來自日日寫」，再把結果交給畫面（導向目錄＋一句短句）。
 * 成功才把暫存標成已套用並清掉正文；失敗保留，同一代號可重試，不丟資料。
 */

export const DAILY_WRITE_TRANSFER_PARAM = 'dailyWriteTransfer';
export const DAILY_WRITE_ARRIVAL_KEY = 'jiufang-novel-m.daily-write-arrival.v1';

export interface DailyWriteArrival {
  /** 要進入目錄的稿子；null 代表沒有可進的稿（例如全部是空篇）。 */
  projectId: string | null;
  /** 目錄上看到的一句話（成功或失敗說明）。 */
  message: string;
  ok: boolean;
  /** WO-180：因為接收開關關閉而沒放進稿子（不是失敗重試；暫存與日日寫原文都不動）。 */
  blocked?: boolean;
}

export function transferIdFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get(DAILY_WRITE_TRANSFER_PARAM);
  return value && value.trim() !== '' ? value : null;
}

export type ProcessResult = { kind: 'none' } | { kind: 'done'; arrival: DailyWriteArrival };

function failureMessage(outcome: Extract<ApplyOutcome, { kind: 'failed' }>): string {
  return outcome.reason === 'no-space' ? DAILY_WRITE_PLACE_RETRY_NO_SPACE : DAILY_WRITE_PLACE_RETRY;
}

/**
 * 這次結果要不要把網址上的傳送代號清掉。
 * 只有「已經處理完」（成功、已套用過、找不到）才清；放進稿子失敗（暫存仍是 pending）要留著，
 * 作家清出空間後重新整理，同一代號就會再放一次，不必回日日寫重傳。
 */
export function shouldClearTransferParam(result: ProcessResult | null): boolean {
  return !result || result.kind === 'none' || result.arrival.ok || result.arrival.blocked === true;
}

/** 消化一筆暫存。已套用過、找不到或不是待處理的，回 none（不重複寫）。 */
export async function processDailyWriteTransfer(
  transferId: string,
  inbox: InboxStore,
  apply: typeof applyDailyWriteWorks = applyDailyWriteWorks,
  isReceiveEnabled: () => boolean = readReceiveDailyWrite,
): Promise<ProcessResult> {
  let record: InboxRecord | null;
  try {
    record = await inbox.get(transferId);
  } catch {
    return { kind: 'done', arrival: { projectId: null, ok: false, message: DAILY_WRITE_PLACE_RETRY } };
  }
  if (!record || record.status !== 'pending') return { kind: 'none' };

  // WO-180：連動開關關閉就不放進「來自日日寫」；暫存原樣保留，不誤刪。
  if (!isReceiveEnabled()) {
    return {
      kind: 'done',
      arrival: { projectId: null, ok: false, blocked: true, message: DAILY_WRITE_RECEIVE_OFF },
    };
  }

  const outcome = await apply(record.works);
  if (outcome.kind === 'failed') {
    // 暫存保留，同一代號可重試。
    return { kind: 'done', arrival: { projectId: null, ok: false, message: failureMessage(outcome) } };
  }
  try {
    // 已放進稿子：留下代號（之後同一代號不再重寫），正文不長期留在暫存。
    await inbox.put({ ...record, works: [], status: 'applied' });
  } catch {
    // 稿子已寫好；清不掉暫存不影響結果（同一份內容再套用會被判為沒改過而略過）。
  }
  return {
    kind: 'done',
    arrival: {
      projectId: outcome.projectId,
      ok: true,
      message: dailyWriteArrivalToast(outcome.added, outcome.skippedUnchanged),
    },
  };
}

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function stashArrival(arrival: DailyWriteArrival, target: Pick<Storage, 'setItem'> | null = storage()): void {
  try {
    target?.setItem(DAILY_WRITE_ARRIVAL_KEY, JSON.stringify(arrival));
  } catch {
    // 私人瀏覽可能不准寫入；這次就不顯示短句，稿子本身已經放好。
  }
}

/** 取出並清掉這次傳送的結果（一次有效，之後重新整理不會再導向）。 */
export function takeArrival(
  target: Pick<Storage, 'getItem' | 'removeItem'> | null = storage(),
): DailyWriteArrival | null {
  if (!target) return null;
  let raw: string | null = null;
  try {
    raw = target.getItem(DAILY_WRITE_ARRIVAL_KEY);
    target.removeItem(DAILY_WRITE_ARRIVAL_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DailyWriteArrival>;
    if (typeof parsed.message !== 'string' || typeof parsed.ok !== 'boolean') return null;
    return {
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId : null,
      message: parsed.message,
      ok: parsed.ok,
      ...(parsed.blocked === true ? { blocked: true } : {}),
    };
  } catch {
    return null;
  }
}

/** 導向目錄的路徑：不帶章 id，也不走 resumeChapterId／manuscriptWritePath。 */
export function arrivalPath(arrival: DailyWriteArrival): string {
  return arrival.projectId ? `/p/${arrival.projectId}/write` : '/';
}
