import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DAILY_WRITE_RECEIVED,
  DAILY_WRITE_RECEIVED_PLACING,
  DAILY_WRITE_RECEIVE_OFF,
} from '../copy/dailyWriteCopy';
import { LINK_RECEIVE_HINT, LINK_RECEIVE_SAVE_FAILED, LINK_RECEIVE_TITLE, linkReceiveAria } from '../copy/linkCopy';
import type { ApplyOutcome } from '../db/dailyWriteApply';
import { createSchedule, type GoalSchedule } from '../domain/dailyGoal';
import { DAILY_WRITE_ACK_TYPE, DAILY_WRITE_PAYLOAD_TYPE, type DailyWriteWork } from '../domain/dailyWriteReceive';
import {
  WORD_COUNT_KIND,
  WORD_COUNT_SOURCE,
  buildWordCountExport,
  scheduleDailyWords,
  serializeWordCountExport,
  wordCountFilename,
} from '../domain/wordCountExport';
import { createMemoryInbox } from '../receive/inbox';
import { createReceiver, type AckMessage, type ReceiveUi } from '../receive/receiver';
import { processDailyWriteTransfer, shouldClearTransferParam, takeArrival, stashArrival } from './dailyWriteArrival';
import { createState, wordCountBooksOf, type SampleState } from './sampleStore';
import {
  LINK_RECEIVE_STORAGE_KEY,
  receiveDailyWriteSnapshot,
  subscribeReceiveDailyWrite,
  getOrCreateSourceId,
  readReceiveDailyWrite,
  writeReceiveDailyWrite,
} from './dailyWriteLink';

function fromSchedule(schedule: GoalSchedule) {
  return { books: [scheduleDailyWords(schedule)], dayRolloverHour: schedule.dayEndHour };
}

function memoryStore(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

const SELF = 'https://jiufang-novel-m.pages.dev';
const DW = 'https://jiufang-daily-write.pages.dev';
const NOW = Date.parse('2026-12-28T10:00:00+08:00');

function work(id: string): DailyWriteWork {
  return { sourceWorkId: id, localDate: '2026-12-27', title: '範例：晴天', body: '今天去散步。' };
}

function payload() {
  return {
    type: DAILY_WRITE_PAYLOAD_TYPE,
    protocolVersion: 1,
    transferId: 't-1',
    sentAt: '2026-12-28T09:59:30+08:00',
    chunk: { index: 0, total: 1 },
    works: [work('a')],
  };
}

function setup(enabled: () => boolean) {
  const inbox = createMemoryInbox();
  const replies: AckMessage[] = [];
  const uis: ReceiveUi[] = [];
  const receiver = createReceiver({
    selfOrigin: SELF,
    inbox,
    now: () => NOW,
    isReceiveEnabled: enabled,
    reply: (_origin, message) => replies.push(message),
    onUi: (ui) => uis.push(ui),
  });
  return { inbox, replies, uis, receiver };
}

describe('WO-180 (a) 接收開關預設關閉、關閉時攔截不寫入', () => {
  it('沒存過、存了怪值、讀取丟錯，一律是關閉；只有 1 才開', () => {
    expect(readReceiveDailyWrite(memoryStore())).toBe(false);
    expect(readReceiveDailyWrite(memoryStore({ [LINK_RECEIVE_STORAGE_KEY]: 'yes' }))).toBe(false);
    expect(readReceiveDailyWrite(null)).toBe(false);
    expect(
      readReceiveDailyWrite({
        getItem: () => {
          throw new Error('denied');
        },
      }),
    ).toBe(false);
    expect(readReceiveDailyWrite(memoryStore({ [LINK_RECEIVE_STORAGE_KEY]: '1' }))).toBe(true);
  });

  it('開關記在本機設定（localStorage 一把鍵），可開可關', () => {
    const store = memoryStore();
    writeReceiveDailyWrite(true, store);
    expect(store.map.get(LINK_RECEIVE_STORAGE_KEY)).toBe('1');
    expect(readReceiveDailyWrite(store)).toBe(true);
    writeReceiveDailyWrite(false, store);
    expect(readReceiveDailyWrite(store)).toBe(false);
  });

  it('設定頁文字：稱「日日寫」「文章」，不出現「九方日日寫」「稿子」，預設關閉', () => {
    expect(LINK_RECEIVE_TITLE).toBe('接收日日寫傳來的文章');
    expect(LINK_RECEIVE_HINT).toContain('預設關閉');
    expect(linkReceiveAria(false)).toBe('接收日日寫傳來的文章，已關閉，點兩下開啟');
    expect(linkReceiveAria(true)).toBe('接收日日寫傳來的文章，已開啟，點兩下關閉');
    for (const text of [LINK_RECEIVE_TITLE, LINK_RECEIVE_HINT, DAILY_WRITE_RECEIVE_OFF]) {
      expect(text).not.toContain('九方日日寫');
    }
    expect(LINK_RECEIVE_TITLE).not.toContain('稿子');
  });

  it('接收頁：開關關閉時不寫暫存、回 error（日日寫不當成已送達）、畫面說明開關關閉', async () => {
    const { receiver, inbox, replies, uis } = setup(() => false);
    await receiver.handleMessage({ origin: DW, data: payload() });
    expect(await inbox.get('t-1')).toBeNull();
    expect(replies).toEqual([
      {
        type: DAILY_WRITE_ACK_TYPE,
        protocolVersion: 1,
        transferId: 't-1',
        chunkIndex: 0,
        status: 'error',
        message: DAILY_WRITE_RECEIVE_OFF,
      },
    ]);
    expect(uis).toEqual([{ kind: 'failed', message: DAILY_WRITE_RECEIVE_OFF }]);
    expect(DAILY_WRITE_RECEIVE_OFF).toContain('日日寫裡的原文還在');
  });

  it('接收頁：名單外來源即使開關關閉也完全不回覆', async () => {
    const { receiver, replies, uis } = setup(() => false);
    await receiver.handleMessage({ origin: 'https://evil.example', data: payload() });
    expect(replies).toEqual([]);
    expect(uis).toEqual([]);
  });

  it('主 App：開關關閉時不套用、不寫「來自日日寫」，暫存原樣保留並清掉網址代號', async () => {
    const inbox = createMemoryInbox();
    await inbox.put({ transferId: 't-1', receivedAt: 1, sentAt: null, projectTitle: null, works: [work('a')], status: 'pending' });
    let applied = 0;
    const result = await processDailyWriteTransfer(
      't-1',
      inbox,
      async (): Promise<ApplyOutcome> => {
        applied += 1;
        return { kind: 'applied', projectId: 'p', added: 1, skippedUnchanged: 0, createdBook: true };
      },
      () => false,
    );
    expect(applied).toBe(0);
    expect(result).toEqual({
      kind: 'done',
      arrival: { projectId: null, ok: false, blocked: true, message: DAILY_WRITE_RECEIVE_OFF },
    });
    expect((await inbox.get('t-1'))!.status).toBe('pending');
    expect((await inbox.get('t-1'))!.works).toHaveLength(1);
    expect(shouldClearTransferParam(result)).toBe(true);
  });

  it('預設讀本機設定：沒開就不套用（不傳第四個參數）', async () => {
    const inbox = createMemoryInbox();
    await inbox.put({ transferId: 't-1', receivedAt: 1, sentAt: null, projectTitle: null, works: [work('a')], status: 'pending' });
    const result = await processDailyWriteTransfer('t-1', inbox, async () => {
      throw new Error('不應被呼叫');
    });
    expect(result.kind === 'done' && result.arrival.blocked).toBe(true);
  });

  it('blocked 標記可存取（跨頁一次有效）', () => {
    const store = memoryStore();
    stashArrival({ projectId: null, ok: false, blocked: true, message: DAILY_WRITE_RECEIVE_OFF }, store);
    expect(takeArrival(store)).toEqual({ projectId: null, ok: false, blocked: true, message: DAILY_WRITE_RECEIVE_OFF });
  });
});

describe('WO-180 (b) 開啟時正常接收，狀態字串分清楚', () => {
  beforeEach(() => undefined);

  it('開關開啟：寫入暫存、回 ok 且協定字串仍是「已收到」，畫面改用新字串', async () => {
    const { receiver, inbox, replies, uis } = setup(() => true);
    await receiver.handleMessage({ origin: DW, data: payload() });
    expect((await inbox.get('t-1'))!.status).toBe('pending');
    expect(replies.at(-1)).toMatchObject({ status: 'ok', message: '已收到' });
    expect(DAILY_WRITE_RECEIVED).toBe('已收到');
    expect(uis).toEqual([{ kind: 'received', transferId: 't-1' }]);
    expect(DAILY_WRITE_RECEIVED_PLACING).toBe('已收到日日寫傳來的文章，正在放進「來自日日寫」…');
    expect(DAILY_WRITE_RECEIVED_PLACING).not.toBe(DAILY_WRITE_RECEIVED);
  });

  it('接收頁畫面用新字串、回給日日寫的仍用 DAILY_WRITE_RECEIVED', () => {
    const main = readFileSync(new URL('../receive/main.ts', import.meta.url), 'utf8');
    expect(main).toContain('show(DAILY_WRITE_RECEIVED_PLACING)');
    expect(main).not.toContain('show(DAILY_WRITE_RECEIVED)');
    const receiver = readFileSync(new URL('../receive/receiver.ts', import.meta.url), 'utf8');
    expect(receiver).toContain("ack(transferId, chunkIndex, 'ok', DAILY_WRITE_RECEIVED)");
  });

  it('開關開啟：主 App 放進稿子，成功句說「已放進」', async () => {
    const inbox = createMemoryInbox();
    await inbox.put({ transferId: 't-1', receivedAt: 1, sentAt: null, projectTitle: null, works: [work('a')], status: 'pending' });
    const result = await processDailyWriteTransfer(
      't-1',
      inbox,
      async () => ({ kind: 'applied', projectId: 'p-9', added: 1, skippedUnchanged: 0, createdBook: true }),
      () => true,
    );
    expect(result).toEqual({
      kind: 'done',
      arrival: { projectId: 'p-9', ok: true, message: '已放進「來自日日寫」：新增 1 章' },
    });
  });

  it('開關開啟但放進稿子失敗：暫存保留、網址代號保留（可重試），不是 blocked', async () => {
    const inbox = createMemoryInbox();
    await inbox.put({ transferId: 't-1', receivedAt: 1, sentAt: null, projectTitle: null, works: [work('a')], status: 'pending' });
    const result = await processDailyWriteTransfer('t-1', inbox, async () => ({ kind: 'failed', reason: 'write-failed' }), () => true);
    expect(result.kind === 'done' && result.arrival.ok).toBe(false);
    expect(result.kind === 'done' && result.arrival.blocked).toBeUndefined();
    expect(shouldClearTransferParam(result)).toBe(false);
    expect((await inbox.get('t-1'))!.status).toBe('pending');
    expect(result.kind === 'done' && result.arrival.message).toContain('再試一次');
  });

  it('提示條：失敗有「再試一次」，接收關閉沒有', () => {
    const source = readFileSync(new URL('../components/DailyWriteArrival.tsx', import.meta.url), 'utf8');
    expect(source).toContain('data-testid="daily-write-retry"');
    expect(source).toMatch(/notice\.blocked \? null/);
  });
});

describe('WO-180 (c) 匯出字數小檔案符合 v1 規格且不含書名／內文', () => {
  const schedule: GoalSchedule = {
    ...createSchedule({ dayEndHour: 3, defaultGoal: 1000 }),
    settled: [
      { dayKey: '2026-12-26', dayEndHour: 3, wordCount: 0, finalGoal: 1000, achieved: false },
      { dayKey: '2026-12-25', dayEndHour: 3, wordCount: 800, finalGoal: 1000, achieved: false },
    ],
    open: { dayKey: '2026-12-27', dayEndHour: 3, endsAt: '2026-12-28T03:00:00+08:00', wordCount: 1520, goals: [{ at: 'x', goal: 1000 }] },
  };
  const exportedAt = new Date('2026-12-27T15:00:00+08:00');
  const sourceId = 'novel-m:a1b2c3d4e5f6';

  it('欄位、型別、排序與時區完全照 v1', () => {
    const data = buildWordCountExport({ ...fromSchedule(schedule), sourceId, exportedAt, sourceVersion: '0.25.1' })!;
    expect(data).toEqual({
      schemaVersion: 1,
      kind: 'jiufang-daily-word-counts',
      source: 'jiufang-novel-m',
      sourceVersion: '0.25.1',
      dayRolloverHour: 3,
      exportedAt: '2026-12-27T15:00:00+08:00',
      entries: [
        { date: '2026-12-25', words: 800, sourceId },
        { date: '2026-12-27', words: 1520, sourceId },
      ],
    });
    expect(WORD_COUNT_KIND).toBe('jiufang-daily-word-counts');
    expect(WORD_COUNT_SOURCE).toBe('jiufang-novel-m');
  });

  it('逐欄符合規格限制', () => {
    const data = buildWordCountExport({ ...fromSchedule(schedule), sourceId, exportedAt })!;
    expect(data.schemaVersion).toBe(1);
    expect(Number.isInteger(data.dayRolloverHour) && data.dayRolloverHour >= 0 && data.dayRolloverHour <= 23).toBe(true);
    expect(data.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(data.entries.length).toBeGreaterThanOrEqual(1);
    expect(data.entries.length).toBeLessThanOrEqual(3660);
    for (const entry of data.entries) {
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isInteger(entry.words) && entry.words >= 0 && entry.words <= 1_000_000).toBe(true);
      expect(entry.sourceId).toMatch(/^[A-Za-z0-9:_-]{1,64}$/);
      expect(Object.keys(entry).sort()).toEqual(['date', 'sourceId', 'words']);
    }
    expect(Object.keys(data).sort()).toEqual(
      ['dayRolloverHour', 'entries', 'exportedAt', 'kind', 'schemaVersion', 'source'],
    );
  });

  it('沒有任何字數時不產空檔；字數上限與筆數上限會被夾住', () => {
    expect(buildWordCountExport({ ...fromSchedule(createSchedule()), sourceId, exportedAt })).toBeNull();
    const big: GoalSchedule = {
      ...createSchedule(),
      settled: [{ dayKey: '2026-01-01', dayEndHour: 0, wordCount: 5_000_000, finalGoal: 1, achieved: true }],
    };
    expect(buildWordCountExport({ ...fromSchedule(big), sourceId, exportedAt })!.entries[0]!.words).toBe(1_000_000);
    const many: GoalSchedule = {
      ...createSchedule(),
      settled: Array.from({ length: 3700 }, (_, i) => ({
        dayKey: new Date(Date.UTC(2010, 0, 1 + i)).toISOString().slice(0, 10),
        dayEndHour: 0,
        wordCount: 10,
        finalGoal: 1,
        achieved: true,
      })),
    };
    const entries = buildWordCountExport({ ...fromSchedule(many), sourceId, exportedAt })!.entries;
    expect(entries).toHaveLength(3660);
    expect(entries.at(-1)!.date).toBe(new Date(Date.UTC(2010, 0, 3700)).toISOString().slice(0, 10));
  });

  it('不含書名、章名與內文：檔案文字裡找不到，也沒有多餘欄位', () => {
    // 刻意讓稿子相關資料存在於同一份狀態旁，確認它們不會被帶進去。
    const secret = ['雨夜的燈', '第一章 出發', '他推開門，走進雨裡。'];
    const data = buildWordCountExport({ ...fromSchedule(schedule), sourceId, exportedAt })!;
    const text = new TextDecoder().decode(serializeWordCountExport(data));
    for (const word of secret) expect(text).not.toContain(word);
    for (const key of ['title', 'book', 'chapter', 'body', 'text', 'path', 'device', 'project']) {
      expect(text.toLowerCase()).not.toContain(`"${key}`);
    }
    expect(JSON.parse(text)).toEqual(data);
    expect(serializeWordCountExport(data).byteLength).toBeLessThan(512 * 1024);
  });

  it('檔名取臺北日期：jiufang-words-YYYY-MM-DD.json', () => {
    expect(wordCountFilename(new Date('2026-12-27T23:30:00+08:00'))).toBe('jiufang-words-2026-12-27.json');
    expect(wordCountFilename(new Date('2026-12-27T17:00:00Z'))).toBe('jiufang-words-2026-12-28.json');
  });

  it('sourceId 匿名、固定且符合格式；存不進去也能產出合格的', () => {
    const store = memoryStore();
    const first = getOrCreateSourceId(store);
    expect(first).toMatch(/^novel-m:[a-z0-9]{12}$/);
    expect(getOrCreateSourceId(store)).toBe(first);
    expect(getOrCreateSourceId(null)).toMatch(/^novel-m:[a-z0-9]{12}$/);
  });

  it('匯出模組不 import 任何書本資料（只吃 schedule）', () => {
    const source = readFileSync(new URL('../domain/wordCountExport.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from '\.\/(?!dailyGoal)/);
    expect(source).not.toMatch(/from '\.\.\//);
  });
});

describe('WO-180 修正 (a) 匯出為本機所有非「來自日日寫」稿子的當日實寫總字數', () => {
  const exportedAt = new Date('2026-12-28T10:00:00+08:00');
  const sourceId = 'novel-m:a1b2c3d4e5f6';

  function row(date: string, words: number) {
    return { id: 1, date, duration: 0, word_count: words, ai_continuation_count: 0, ai_continuation_chars: 0, ai_chat_count: 0 };
  }
  function project(id: string) {
    return { id, title: `書名${id}`, origin: 'demo', nodes: [] } as unknown as SampleState['projects'][number];
  }
  /** 三本書：A、B 是自己寫的，DW 是「來自日日寫」；active 決定目前開哪一本。 */
  function stateWith(active: 'A' | 'B' | 'DW'): SampleState {
    const base = createState(new Date('2026-12-28T10:00:00+08:00'));
    const logsById: Record<string, ReturnType<typeof row>[]> = {
      A: [row('2026-12-28', 500), row('2026-12-27', 100)],
      B: [row('2026-12-28', 300)],
      DW: [row('2026-12-28', 9999)],
    };
    return {
      ...base,
      projects: [project('A'), project('B'), project('DW')],
      activeProjectId: active,
      logs: logsById[active] as unknown as SampleState['logs'],
      logsById: logsById as unknown as SampleState['logsById'],
      goalById: {},
    };
  }
  function exportFrom(active: 'A' | 'B' | 'DW', at = exportedAt) {
    const state = stateWith(active);
    return buildWordCountExport({
      books: wordCountBooksOf(state, new Set(['DW']), at),
      dayRolloverHour: state.schedule.dayEndHour,
      sourceId,
      exportedAt: at,
    })!;
  }

  it('同一天寫了兩本：從哪一本開設定匯出，都是兩本加總，且不含日日寫那本', () => {
    for (const active of ['A', 'B', 'DW'] as const) {
      expect(exportFrom(active).entries).toEqual([
        { date: '2026-12-27', words: 100, sourceId },
        { date: '2026-12-28', words: 800, sourceId },
      ]);
    }
  });

  it('同日重匯結果一致（不疊加、不隨匯出時間改變）', () => {
    const first = exportFrom('A');
    const again = exportFrom('B', new Date('2026-12-28T22:00:00+08:00'));
    expect(again.entries).toEqual(first.entries);
  });

  it('在「來自日日寫」那本續寫的字數不計入；只有那一本有字時不產空檔', () => {
    const state = stateWith('DW');
    const books = wordCountBooksOf(state, new Set(['DW']), exportedAt);
    expect(books).toHaveLength(2);
    const onlyDw = { ...state, projects: [project('DW')] };
    const none = buildWordCountExport({
      books: wordCountBooksOf(onlyDw, new Set(['DW']), exportedAt),
      dayRolloverHour: 0,
      sourceId,
      exportedAt,
    });
    expect(none).toBeNull();
  });

  it('同一本書同一天只算一筆、不同書才相加；內容仍只有日期與字數', () => {
    const data = buildWordCountExport({
      books: [
        [
          { dayKey: '2026-12-28', wordCount: 200 },
          { dayKey: '2026-12-28', wordCount: 250 },
        ],
        [{ dayKey: '2026-12-28', wordCount: 50 }],
      ],
      dayRolloverHour: 0,
      sourceId,
      exportedAt,
    })!;
    expect(data.entries).toEqual([{ date: '2026-12-28', words: 300, sourceId }]);
    const text = new TextDecoder().decode(serializeWordCountExport(data));
    expect(text).not.toContain('書名');
  });

  it('設定頁匯出會用本機稿子清單排除日日寫稿（任何日日寫附加表狀態都排除），讀不到清單就不匯出', () => {
    const source = readFileSync(new URL('../screens/SettingsScreen.tsx', import.meta.url), 'utf8');
    expect(source).toContain("book.dailyWrite.kind !== 'absent'");
    expect(source).toMatch(/catch \{\s*return LINK_EXPORT_FAILED;/);
    expect(source).not.toContain('exportWordCounts(state.schedule)');
  });
});

describe('WO-180 修正 (b) 接收開關反映實際儲存並同步跨分頁變更', () => {
  type Listener = (event: { key: string | null }) => void;
  const original = (globalThis as { window?: unknown }).window;
  let storageListeners: Set<Listener>;
  let backing: Map<string, string>;
  let failWrites: boolean;

  beforeEach(() => {
    storageListeners = new Set();
    backing = new Map();
    failWrites = false;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => backing.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (failWrites) throw new Error('QuotaExceededError');
          backing.set(k, v);
        },
      },
      addEventListener: (_type: string, fn: Listener) => void storageListeners.add(fn),
      removeEventListener: (_type: string, fn: Listener) => void storageListeners.delete(fn),
    };
  });
  afterEach(() => {
    (globalThis as { window?: unknown }).window = original;
  });

  it('別的分頁改了開關：收到 storage 事件就通知，畫面讀到的是最新的實際值', () => {
    let notified = 0;
    const off = subscribeReceiveDailyWrite(() => {
      notified += 1;
    });
    expect(receiveDailyWriteSnapshot()).toBe(false);
    backing.set(LINK_RECEIVE_STORAGE_KEY, '1'); // 另一個分頁寫入
    for (const fn of storageListeners) fn({ key: LINK_RECEIVE_STORAGE_KEY });
    expect(notified).toBe(1);
    expect(receiveDailyWriteSnapshot()).toBe(true);
    for (const fn of storageListeners) fn({ key: 'other-key' }); // 不相干的鍵不理
    expect(notified).toBe(1);
    backing.delete(LINK_RECEIVE_STORAGE_KEY);
    for (const fn of storageListeners) fn({ key: null }); // 整個儲存被清空
    expect(notified).toBe(2);
    expect(receiveDailyWriteSnapshot()).toBe(false);
    off();
    expect(storageListeners.size).toBe(0);
  });

  it('同分頁寫入會通知訂閱者，成功回 true', () => {
    let notified = 0;
    const off = subscribeReceiveDailyWrite(() => {
      notified += 1;
    });
    expect(writeReceiveDailyWrite(true)).toBe(true);
    expect(notified).toBe(1);
    expect(receiveDailyWriteSnapshot()).toBe(true);
    off();
  });

  it('寫入本機儲存失敗：回 false、顯示值維持實際儲存值，不假裝切換成功', () => {
    failWrites = true;
    let notified = 0;
    const off = subscribeReceiveDailyWrite(() => {
      notified += 1;
    });
    expect(writeReceiveDailyWrite(true)).toBe(false);
    expect(receiveDailyWriteSnapshot()).toBe(false);
    expect(notified).toBe(1); // 通知後畫面重讀，仍是關閉
    expect(writeReceiveDailyWrite(true, null)).toBe(false);
    off();
  });

  it('設定頁寫入失敗時顯示白話提示', () => {
    const source = readFileSync(new URL('../screens/SettingsScreen.tsx', import.meta.url), 'utf8');
    expect(source).toContain('actions.toast(LINK_RECEIVE_SAVE_FAILED)');
    expect(LINK_RECEIVE_SAVE_FAILED).toBe('無法儲存這個設定，請確認瀏覽器沒有封鎖本機儲存');
  });
});
