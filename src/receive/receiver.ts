import {
  DAILY_WRITE_FAILED,
  DAILY_WRITE_NO_SPACE,
  DAILY_WRITE_RECEIVE_OFF,
  DAILY_WRITE_RECEIVED,
  DAILY_WRITE_UNSUPPORTED,
} from '../copy/dailyWriteCopy';
import {
  DAILY_WRITE_ACK_TYPE,
  DAILY_WRITE_PROTOCOL_VERSION,
  DAILY_WRITE_READY_TYPE,
  allowedSenderOrigins,
  isAllowedSender,
  parsePayloadMessage,
  type DailyWriteWork,
} from '../domain/dailyWriteReceive';
import type { InboxStore } from './inbox';

/**
 * WO-145：薄接收頁的握手邏輯（純函式式，popup／postMessage／IndexedDB 都由外面注入，方便測試）。
 * - 名單外的訊息完全忽略、不回覆。
 * - 中間批入列後回 ok；最後一批必須等獨立暫存寫入成功才回 ok（message 為「已收到」）。
 * - 過期（sentAt 超過 10 分鐘）或已處理過的 transferId 不寫入。
 * - WO-180：「接收日日寫傳來的文章」開關關閉時，完全不收、不寫暫存，回 error 讓日日寫保留原文，畫面說明開關目前關閉。
 * - 不帶 importedCount／skippedCount／projectCreated（協定可選，稿子此時還沒寫）。
 */

/** sentAt 超過這個時間就當作過期的傳送。 */
export const STALE_TRANSFER_MS = 10 * 60 * 1000;

export type AckStatus = 'ok' | 'error' | 'unsupported-version';

export interface AckMessage {
  type: string;
  protocolVersion: number;
  transferId: string;
  chunkIndex: number;
  status: AckStatus;
  message?: string;
}

export interface ReadyMessage {
  type: string;
  protocolVersion: number;
}

export type ReceiveUi =
  | { kind: 'received'; transferId: string }
  | { kind: 'failed'; message: string };

export interface ReceiverDeps {
  /** 本頁自己的 origin（決定使用哪一份名單）。 */
  selfOrigin: string;
  inbox: InboxStore;
  now: () => number;
  /** WO-180：連動設定的接收開關（預設關閉）。每次收到文章才讀，不快取。 */
  isReceiveEnabled: () => boolean;
  /** 回覆給當次通過檢查的 origin；targetOrigin 絕不用 *。 */
  reply: (targetOrigin: string, message: AckMessage) => void;
  onUi: (ui: ReceiveUi) => void;
}

export interface ReceiveEvent {
  origin: string;
  data: unknown;
}

interface Collecting {
  transferId: string;
  total: number;
  chunks: Map<number, DailyWriteWork[]>;
  sentAt: string | null;
  projectTitle: string | null;
}

/** 就緒訊息（物件，不是字串）。 */
export function readyMessage(): ReadyMessage {
  return { type: DAILY_WRITE_READY_TYPE, protocolVersion: DAILY_WRITE_PROTOCOL_VERSION };
}

/** 載入後要送 ready 的目標：只送給名單內的精確 origin，沒有萬用字元。 */
export function readyTargets(selfOrigin: string): readonly string[] {
  return allowedSenderOrigins(selfOrigin);
}

function ack(
  transferId: string,
  chunkIndex: number,
  status: AckStatus,
  message?: string,
): AckMessage {
  return {
    type: DAILY_WRITE_ACK_TYPE,
    protocolVersion: DAILY_WRITE_PROTOCOL_VERSION,
    transferId,
    chunkIndex,
    status,
    ...(message ? { message } : {}),
  };
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'QuotaExceededError';
}

export function createReceiver(deps: ReceiverDeps) {
  let collecting: Collecting | null = null;
  /** 這一頁已經收完（或判定結束）的傳送；同一代號再來一律忽略。 */
  const finished = new Set<string>();

  function isStale(sentAt: string | null): boolean {
    if (sentAt === null) return false;
    const sent = Date.parse(sentAt);
    if (Number.isNaN(sent)) return false;
    return deps.now() - sent > STALE_TRANSFER_MS;
  }

  async function handleMessage(event: ReceiveEvent): Promise<void> {
    if (!isAllowedSender(deps.selfOrigin, event.origin)) return;
    const parsed = parsePayloadMessage(event.data);
    if (parsed.kind === 'ignore') return;

    if (parsed.kind === 'unsupported-version') {
      if (parsed.transferId === null) return;
      deps.reply(event.origin, ack(parsed.transferId, parsed.chunkIndex ?? 0, 'unsupported-version', DAILY_WRITE_UNSUPPORTED));
      deps.onUi({ kind: 'failed', message: DAILY_WRITE_UNSUPPORTED });
      return;
    }
    if (parsed.kind === 'invalid') {
      if (parsed.transferId === null) return;
      deps.reply(event.origin, ack(parsed.transferId, parsed.chunkIndex ?? 0, 'error', DAILY_WRITE_FAILED));
      deps.onUi({ kind: 'failed', message: DAILY_WRITE_FAILED });
      return;
    }

    const { payload } = parsed;
    // WO-180：開關關閉就不收。回 error（不是 ok），日日寫才不會當成已送達而動到原文。
    if (!deps.isReceiveEnabled()) {
      deps.reply(
        event.origin,
        ack(payload.transferId, payload.chunkIndex, 'error', DAILY_WRITE_RECEIVE_OFF),
      );
      deps.onUi({ kind: 'failed', message: DAILY_WRITE_RECEIVE_OFF });
      return;
    }
    const { transferId, chunkIndex, chunkTotal } = payload;
    if (finished.has(transferId)) return;
    if (isStale(payload.sentAt)) return;

    // 新的傳送代號取代還沒收完的舊傳送。
    if (!collecting || collecting.transferId !== transferId) {
      collecting = {
        transferId,
        total: chunkTotal,
        chunks: new Map(),
        sentAt: payload.sentAt,
        projectTitle: payload.projectTitle,
      };
    }
    const current = collecting;
    if (current.total !== chunkTotal) {
      deps.reply(event.origin, ack(transferId, chunkIndex, 'error', DAILY_WRITE_FAILED));
      deps.onUi({ kind: 'failed', message: DAILY_WRITE_FAILED });
      return;
    }
    // 重複的同一批以最後一次合格內容為準。
    current.chunks.set(chunkIndex, payload.works);

    const isLast = chunkIndex + 1 === chunkTotal;
    if (!isLast) {
      deps.reply(event.origin, ack(transferId, chunkIndex, 'ok'));
      return;
    }

    // 最後一批：缺批不假裝完成。
    for (let i = 0; i < chunkTotal; i += 1) {
      if (!current.chunks.has(i)) {
        deps.reply(event.origin, ack(transferId, chunkIndex, 'error', DAILY_WRITE_FAILED));
        deps.onUi({ kind: 'failed', message: DAILY_WRITE_FAILED });
        return;
      }
    }

    const works: DailyWriteWork[] = [];
    for (let i = 0; i < chunkTotal; i += 1) works.push(...current.chunks.get(i)!);

    // 已經有同一代號的紀錄（含已套用）就不覆蓋。
    try {
      const existing = await deps.inbox.get(transferId);
      if (existing) {
        finished.add(transferId);
        return;
      }
      await deps.inbox.put({
        transferId,
        receivedAt: deps.now(),
        sentAt: current.sentAt,
        projectTitle: current.projectTitle,
        works,
        status: 'pending',
      });
    } catch (error) {
      const message = isQuotaError(error) ? DAILY_WRITE_NO_SPACE : DAILY_WRITE_FAILED;
      deps.reply(event.origin, ack(transferId, chunkIndex, 'error', message));
      deps.onUi({ kind: 'failed', message });
      return;
    }

    finished.add(transferId);
    collecting = null;
    // 暫存寫完才回最後一批 ok。
    deps.reply(event.origin, ack(transferId, chunkIndex, 'ok', DAILY_WRITE_RECEIVED));
    deps.onUi({ kind: 'received', transferId });
  }

  return { handleMessage };
}
