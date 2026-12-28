import { describe, expect, it } from 'vitest';
import {
  DAILY_WRITE_ACK_TYPE,
  DAILY_WRITE_PAYLOAD_TYPE,
  type DailyWriteWork,
} from '../domain/dailyWriteReceive';
import { createMemoryInbox, type InboxRecord, type InboxStore } from './inbox';
import {
  STALE_TRANSFER_MS,
  createReceiver,
  readyMessage,
  readyTargets,
  type AckMessage,
  type ReceiveUi,
} from './receiver';

const SELF = 'https://jiufang-novel-m.pages.dev';
const DW = 'https://jiufang-daily-write.pages.dev';
const NOW = Date.parse('2026-11-29T10:00:00+08:00');

function work(id: string, body = '今天去散步。'): DailyWriteWork {
  return { sourceWorkId: id, localDate: '2026-11-25', title: '範例：晴天', body };
}

function payload(index: number, total: number, works: DailyWriteWork[], over: Record<string, unknown> = {}) {
  return {
    type: DAILY_WRITE_PAYLOAD_TYPE,
    protocolVersion: 1,
    transferId: 't-1',
    sentAt: '2026-11-29T09:59:30+08:00',
    chunk: { index, total },
    works,
    ...over,
  };
}

function setup(inbox: InboxStore = createMemoryInbox(), selfOrigin = SELF) {
  const replies: Array<{ origin: string; message: AckMessage }> = [];
  const uis: ReceiveUi[] = [];
  const receiver = createReceiver({
    selfOrigin,
    inbox,
    now: () => NOW,
    isReceiveEnabled: () => true,
    reply: (origin, message) => replies.push({ origin, message }),
    onUi: (ui) => uis.push(ui),
  });
  return { receiver, replies, uis, inbox };
}

describe('WO-145 接收握手', () => {
  it('ready 是一般物件，type 用 U+2192，只送給名單內的精確 origin', () => {
    const ready = readyMessage();
    expect(typeof ready).toBe('object');
    expect(ready).toEqual({ type: 'jiufang.daily-write→editor-m/ready', protocolVersion: 1 });
    expect(readyTargets(SELF)).toEqual([DW]);
    expect(readyTargets('http://localhost:4173')).toEqual(['http://localhost:8765', 'http://127.0.0.1:8765']);
    for (const target of readyTargets('https://x.jiufang-novel-m.pages.dev')) expect(target).not.toBe('*');
  });

  it('名單外的來源完全忽略：不回覆、不寫暫存', async () => {
    const { receiver, replies, uis, inbox } = setup();
    await receiver.handleMessage({ origin: 'https://evil.example', data: payload(0, 1, [work('a')]) });
    await receiver.handleMessage({ origin: 'https://send-to-editor-m.jiufang-daily-write.pages.dev', data: payload(0, 1, [work('a')]) });
    expect(replies).toEqual([]);
    expect(uis).toEqual([]);
    expect(await inbox.get('t-1')).toBeNull();
  });

  it('字串訊息（JSON.stringify）忽略、不寫入、不回覆', async () => {
    const { receiver, replies, inbox } = setup();
    await receiver.handleMessage({ origin: DW, data: JSON.stringify(payload(0, 1, [work('a')])) });
    expect(replies).toEqual([]);
    expect(await inbox.get('t-1')).toBeNull();
  });

  it('單批：暫存寫完才回 ok（message 已收到），ack 是物件、targetOrigin 是 event.origin', async () => {
    let putFinished = false;
    const order: string[] = [];
    const memory = createMemoryInbox();
    const inbox: InboxStore = {
      ...memory,
      get: (id) => memory.get(id),
      remove: (id) => memory.remove(id),
      async put(record) {
        order.push('put-start');
        await Promise.resolve();
        await memory.put(record);
        putFinished = true;
        order.push('put-done');
      },
    };
    const replies: AckMessage[] = [];
    const origins: string[] = [];
    const receiver = createReceiver({
      selfOrigin: SELF,
      inbox,
      now: () => NOW,
    isReceiveEnabled: () => true,
      reply: (origin, message) => {
        origins.push(origin);
        order.push('reply');
        expect(putFinished).toBe(true);
        replies.push(message);
      },
      onUi: () => undefined,
    });
    await receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('a')]) });
    expect(order).toEqual(['put-start', 'put-done', 'reply']);
    expect(origins).toEqual([DW]);
    expect(replies[0]).toEqual({
      type: DAILY_WRITE_ACK_TYPE,
      protocolVersion: 1,
      transferId: 't-1',
      chunkIndex: 0,
      status: 'ok',
      message: '已收到',
    });
    const record = (await inbox.get('t-1')) as InboxRecord;
    expect(record.status).toBe('pending');
    expect(record.works.map((w) => w.sourceWorkId)).toEqual(['a']);
  });

  it('最後一批 ack 不帶 importedCount／skippedCount／projectCreated', async () => {
    const { receiver, replies } = setup();
    await receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('a')]) });
    const last = replies.at(-1)!.message as unknown as Record<string, unknown>;
    expect('importedCount' in last).toBe(false);
    expect('skippedCount' in last).toBe(false);
    expect('projectCreated' in last).toBe(false);
  });

  it('多批：中間批回 ok 但還沒寫暫存；收齊最後一批才寫並回 ok；順序依批次', async () => {
    const { receiver, replies, uis, inbox } = setup();
    await receiver.handleMessage({ origin: DW, data: payload(0, 3, [work('a')]) });
    await receiver.handleMessage({ origin: DW, data: payload(1, 3, [work('b')]) });
    expect(replies.map((r) => [r.message.chunkIndex, r.message.status])).toEqual([
      [0, 'ok'],
      [1, 'ok'],
    ]);
    expect(await inbox.get('t-1')).toBeNull();
    expect(uis).toEqual([]);
    await receiver.handleMessage({ origin: DW, data: payload(2, 3, [work('c')]) });
    expect(replies.at(-1)!.message).toMatchObject({ chunkIndex: 2, status: 'ok', message: '已收到' });
    expect(uis).toEqual([{ kind: 'received', transferId: 't-1' }]);
    expect(((await inbox.get('t-1')) as InboxRecord).works.map((w) => w.sourceWorkId)).toEqual(['a', 'b', 'c']);
  });

  it('缺批時最後一批不回 ok、不寫暫存', async () => {
    const { receiver, replies, inbox, uis } = setup();
    await receiver.handleMessage({ origin: DW, data: payload(0, 3, [work('a')]) });
    await receiver.handleMessage({ origin: DW, data: payload(2, 3, [work('c')]) });
    expect(replies.at(-1)!.message.status).toBe('error');
    expect(await inbox.get('t-1')).toBeNull();
    expect(uis.at(-1)?.kind).toBe('failed');
  });

  it('重複的同一批以最後一次內容為準', async () => {
    const { receiver, inbox } = setup();
    await receiver.handleMessage({ origin: DW, data: payload(0, 2, [work('old')]) });
    await receiver.handleMessage({ origin: DW, data: payload(0, 2, [work('new')]) });
    await receiver.handleMessage({ origin: DW, data: payload(1, 2, [work('z')]) });
    expect(((await inbox.get('t-1')) as InboxRecord).works.map((w) => w.sourceWorkId)).toEqual(['new', 'z']);
  });

  it('暫存寫失敗：不回 ok，回 error，畫面顯示失敗；空間不夠用專用句', async () => {
    const memory = createMemoryInbox();
    const failing: InboxStore = {
      ...memory,
      get: (id) => memory.get(id),
      remove: (id) => memory.remove(id),
      put: async () => {
        throw new Error('boom');
      },
    };
    const a = setup(failing);
    await a.receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('a')]) });
    expect(a.replies).toHaveLength(1);
    expect(a.replies[0]!.message.status).toBe('error');
    expect(a.replies[0]!.message.message).toBe('這次沒有收下，請回到日日寫改用文字檔匯出。');

    const quota: InboxStore = {
      ...failing,
      put: async () => {
        throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      },
    };
    const b = setup(quota);
    await b.receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('a')]) });
    expect(b.replies[0]!.message.status).toBe('error');
    expect(b.replies[0]!.message.message).toBe(
      '這個裝置的儲存空間不夠，請先清理稿子，或改用日日寫的文字檔匯出。',
    );
  });

  it('協定版本錯誤：回 unsupported-version、不寫暫存', async () => {
    const { receiver, replies, inbox, uis } = setup();
    await receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('a')], { protocolVersion: 2 }) });
    expect(replies[0]!.message.status).toBe('unsupported-version');
    expect(replies[0]!.message.message).toBe('這次傳來的格式，目前這個版本還不能用。');
    expect(await inbox.get('t-1')).toBeNull();
    expect(uis[0]).toEqual({ kind: 'failed', message: '這次傳來的格式，目前這個版本還不能用。' });
  });

  it('過期的 transferId 不寫入也不回覆', async () => {
    const { receiver, replies, inbox } = setup();
    const old = new Date(NOW - STALE_TRANSFER_MS - 1000).toISOString();
    await receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('a')], { sentAt: old }) });
    expect(replies).toEqual([]);
    expect(await inbox.get('t-1')).toBeNull();
  });

  it('已收完的同一代號再來、或暫存已有同代號紀錄：不覆蓋', async () => {
    const { receiver, replies, inbox } = setup();
    await receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('a')]) });
    await receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('changed')]) });
    expect(replies).toHaveLength(1);
    expect(((await inbox.get('t-1')) as InboxRecord).works[0]!.sourceWorkId).toBe('a');

    const applied = createMemoryInbox();
    await applied.put({
      transferId: 't-1',
      receivedAt: 1,
      sentAt: null,
      projectTitle: null,
      works: [work('applied')],
      status: 'applied',
    });
    const other = setup(applied);
    await other.receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('x')]) });
    expect(other.replies).toEqual([]);
    expect(((await applied.get('t-1')) as InboxRecord).works[0]!.sourceWorkId).toBe('applied');
  });

  it('本機：只在自己是 4173 時收 8765', async () => {
    const local = setup(createMemoryInbox(), 'http://localhost:4173');
    await local.receiver.handleMessage({ origin: DW, data: payload(0, 1, [work('a')]) });
    expect(local.replies).toEqual([]);
    await local.receiver.handleMessage({ origin: 'http://127.0.0.1:8765', data: payload(0, 1, [work('a')]) });
    expect(local.replies[0]!.origin).toBe('http://127.0.0.1:8765');
    expect(local.replies[0]!.message.status).toBe('ok');
  });
});
