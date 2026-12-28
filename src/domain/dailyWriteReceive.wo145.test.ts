import { describe, expect, it } from 'vitest';
import {
  DAILY_WRITE_PAYLOAD_TYPE,
  DAILY_WRITE_READY_TYPE,
  allowedSenderOrigins,
  dailyWriteChapterTitle,
  dailyWriteContentHash,
  isAllowedSender,
  isBlankBody,
  nextDailyWriteBookTitle,
  parsePayloadMessage,
  pickDailyWriteBook,
  planDailyWriteReceive,
  type DailyWriteWork,
} from './dailyWriteReceive';
import { dailyWriteArrivalToast } from '../copy/dailyWriteCopy';
import { sha256Hex } from '../db/fingerprint';

const PROD = 'https://jiufang-novel-m.pages.dev';
const DW_PROD = 'https://jiufang-daily-write.pages.dev';
const DW_PREVIEW = 'https://send-to-editor-m.jiufang-daily-write.pages.dev';

function work(over: Partial<DailyWriteWork> = {}): DailyWriteWork {
  return { sourceWorkId: 'w1', localDate: '2026-11-25', title: '範例：晴天', body: '今天去散步。', ...over };
}

describe('WO-145 來源名單', () => {
  it('正式站只收正式日日寫', () => {
    expect(allowedSenderOrigins(PROD)).toEqual([DW_PROD]);
    expect(isAllowedSender(PROD, DW_PROD)).toBe(true);
    expect(isAllowedSender(PROD, DW_PREVIEW)).toBe(false);
    expect(isAllowedSender(PROD, 'http://localhost:8765')).toBe(false);
  });

  it('預覽站收正式與預覽兩個，不收本機', () => {
    const preview = 'https://abc123.jiufang-novel-m.pages.dev';
    expect(isAllowedSender(preview, DW_PROD)).toBe(true);
    expect(isAllowedSender(preview, DW_PREVIEW)).toBe(true);
    expect(isAllowedSender(preview, 'http://localhost:8765')).toBe(false);
    expect(isAllowedSender(preview, 'https://other.jiufang-daily-write.pages.dev')).toBe(false);
  });

  it('本機只在自己是 4173 時收 8765', () => {
    for (const self of ['http://localhost:4173', 'http://127.0.0.1:4173']) {
      expect(isAllowedSender(self, 'http://localhost:8765')).toBe(true);
      expect(isAllowedSender(self, 'http://127.0.0.1:8765')).toBe(true);
      expect(isAllowedSender(self, DW_PROD)).toBe(false);
      expect(isAllowedSender(self, 'http://localhost:9999')).toBe(false);
    }
    expect(allowedSenderOrigins('http://localhost:5173')).toEqual([]);
    expect(allowedSenderOrigins('http://localhost:8765')).toEqual([]);
  });

  it('自己不是已知網址、或像預覽但不是：空名單', () => {
    expect(allowedSenderOrigins('https://evil.example')).toEqual([]);
    expect(allowedSenderOrigins('https://jiufang-novel-m.pages.dev.evil.example')).toEqual([]);
    expect(allowedSenderOrigins('https://evil-jiufang-novel-m.pages.dev')).toEqual([]);
    expect(allowedSenderOrigins('http://abc.jiufang-novel-m.pages.dev')).toEqual([]);
  });

  it('名單全是精確字串，沒有萬用字元', () => {
    const all = [
      ...allowedSenderOrigins(PROD),
      ...allowedSenderOrigins('https://x.jiufang-novel-m.pages.dev'),
      ...allowedSenderOrigins('http://localhost:4173'),
    ];
    for (const origin of all) expect(origin).not.toMatch(/[*?]/);
  });
});

describe('WO-145 協定核可', () => {
  const base = {
    type: DAILY_WRITE_PAYLOAD_TYPE,
    protocolVersion: 1,
    transferId: 't1',
    chunk: { index: 0, total: 1 },
    works: [work()],
  };

  it('type 的箭頭是 U+2192', () => {
    expect(DAILY_WRITE_READY_TYPE).toBe('jiufang.daily-write→editor-m/ready');
    expect(DAILY_WRITE_READY_TYPE.charCodeAt('jiufang.daily-write'.length)).toBe(0x2192);
  });

  it('只解析物件；字串與別的 type 忽略', () => {
    expect(parsePayloadMessage(JSON.stringify(base)).kind).toBe('ignore');
    expect(parsePayloadMessage(null).kind).toBe('ignore');
    expect(parsePayloadMessage([]).kind).toBe('ignore');
    expect(parsePayloadMessage({ ...base, type: 'x' }).kind).toBe('ignore');
    expect(parsePayloadMessage({ ...base, type: DAILY_WRITE_READY_TYPE }).kind).toBe('ignore');
  });

  it('協定版本不是 1 回 unsupported-version', () => {
    expect(parsePayloadMessage({ ...base, protocolVersion: 2 })).toEqual({
      kind: 'unsupported-version',
      transferId: 't1',
      chunkIndex: 0,
    });
    expect(parsePayloadMessage({ ...base, protocolVersion: undefined }).kind).toBe('unsupported-version');
  });

  it('結構不完整回 invalid', () => {
    expect(parsePayloadMessage({ ...base, transferId: '' }).kind).toBe('invalid');
    expect(parsePayloadMessage({ ...base, chunk: { index: 1, total: 1 } }).kind).toBe('invalid');
    expect(parsePayloadMessage({ ...base, chunk: { index: 0, total: 0 } }).kind).toBe('invalid');
    expect(parsePayloadMessage({ ...base, works: 'x' }).kind).toBe('invalid');
  });

  it('單篇壞掉只略過該篇；title 可為 null；body 可為空字串', () => {
    const parsed = parsePayloadMessage({
      ...base,
      works: [
        work({ sourceWorkId: 'a', title: null }),
        work({ sourceWorkId: 'b', localDate: '2026-13-40' }),
        work({ sourceWorkId: 'c', body: '' }),
        { sourceWorkId: 'd', localDate: '2026-11-25', body: 5 },
      ],
    });
    expect(parsed.kind).toBe('payload');
    if (parsed.kind === 'payload') {
      expect(parsed.payload.works.map((w) => w.sourceWorkId)).toEqual(['a', 'c']);
    }
  });
});

describe('WO-145 章名與空篇', () => {
  it('有標題用全形空白 U+3000，無標題只放日期', () => {
    const named = dailyWriteChapterTitle(work());
    expect(named.title).toBe('2026-11-25　範例：晴天');
    expect(named.title.charCodeAt(10)).toBe(0x3000);
    expect(dailyWriteChapterTitle(work({ title: null })).title).toBe('2026-11-25');
    expect(dailyWriteChapterTitle(work({ title: '  　 ' })).title).toBe('2026-11-25');
  });

  it('超長章名依碼點截到 80，不丟篇', () => {
    const result = dailyWriteChapterTitle(work({ title: '字'.repeat(200) }));
    expect(Array.from(result.title)).toHaveLength(80);
    expect(result.truncated).toBe(true);
  });

  it('標題像「第三章　霧港」也不分章，整篇一章', () => {
    const plan = planDailyWriteReceive(
      [work({ title: '第三章　霧港', body: '第一章\n內容\n\n第二章\n內容' })],
      new Map(),
      [],
    );
    expect(plan.additions).toHaveLength(1);
    expect(plan.additions[0]!.chapterTitle).toBe('2026-11-25　第三章　霧港');
    expect(plan.additions[0]!.work.body).toBe('第一章\n內容\n\n第二章\n內容');
  });

  it('空正文（含全形空白與換行）安全略過、不計入回報；英文數字要建章', () => {
    expect(isBlankBody('')).toBe(true);
    expect(isBlankBody(' \n　\t\r\n')).toBe(true);
    const plan = planDailyWriteReceive(
      [
        work({ sourceWorkId: 'e', body: '  　\n' }),
        work({ sourceWorkId: 'en', body: 'Hello' }),
        work({ sourceWorkId: 'n', body: '123' }),
      ],
      new Map(),
      [],
    );
    expect(plan.additions.map((a) => a.work.sourceWorkId).sort()).toEqual(['en', 'n']);
    expect(plan.ignoredBlank).toBe(1);
    expect(plan.skippedUnchanged).toBe(0);
  });
});

describe('WO-145 內容雜湊與去重', () => {
  it('標題加 LF 加正文的 UTF-8 SHA-256 小寫十六進位', () => {
    const expected = sha256Hex(new TextEncoder().encode('範例：晴天\n今天去散步。'));
    expect(dailyWriteContentHash(work())).toBe(expected);
    expect(dailyWriteContentHash(work())).toMatch(/^[0-9a-f]{64}$/);
    expect(dailyWriteContentHash(work({ title: null }))).toBe(
      sha256Hex(new TextEncoder().encode('\n今天去散步。')),
    );
  });

  it('換行統一成 LF；不含 localDate；不刪首尾空白', () => {
    const a = dailyWriteContentHash(work({ body: 'a\r\nb\rc' }));
    expect(a).toBe(dailyWriteContentHash(work({ body: 'a\nb\nc' })));
    expect(dailyWriteContentHash(work({ localDate: '2026-01-01' }))).toBe(dailyWriteContentHash(work()));
    expect(dailyWriteContentHash(work({ body: ' x' }))).not.toBe(dailyWriteContentHash(work({ body: 'x' })));
  });

  it('雜湊相同略過；不同另存並加（再次傳送）；再改再加 2', () => {
    const w = work();
    const records = new Map([[w.sourceWorkId, { payloadFingerprint: dailyWriteContentHash(w) }]]);
    const same = planDailyWriteReceive([w], records, ['2026-11-25　範例：晴天']);
    expect(same.additions).toHaveLength(0);
    expect(same.skippedUnchanged).toBe(1);

    const changed = work({ body: '改過了。' });
    const first = planDailyWriteReceive([changed], records, ['2026-11-25　範例：晴天']);
    expect(first.additions[0]!.chapterTitle).toBe('2026-11-25　範例：晴天（再次傳送）');
    expect(first.additions[0]!.isResend).toBe(true);

    const second = planDailyWriteReceive([changed], records, [
      '2026-11-25　範例：晴天',
      '2026-11-25　範例：晴天（再次傳送）',
    ]);
    expect(second.additions[0]!.chapterTitle).toBe('2026-11-25　範例：晴天（再次傳送 2）');
  });

  it('只改寫作日、標題正文沒變：視為未改', () => {
    const w = work();
    const records = new Map([[w.sourceWorkId, { payloadFingerprint: dailyWriteContentHash(w) }]]);
    expect(planDailyWriteReceive([work({ localDate: '2026-12-01' })], records, []).skippedUnchanged).toBe(1);
  });

  it('新章依日期由舊到新排序', () => {
    const plan = planDailyWriteReceive(
      [
        work({ sourceWorkId: 'b', localDate: '2026-11-26', title: null, body: 'b' }),
        work({ sourceWorkId: 'a', localDate: '2026-11-24', title: null, body: 'a' }),
        work({ sourceWorkId: 'c', localDate: '2026-11-24', title: null, body: 'c' }),
      ],
      new Map(),
      [],
    );
    expect(plan.additions.map((a) => a.work.sourceWorkId)).toEqual(['a', 'c', 'b']);
  });
});

describe('WO-145 尋書與書名', () => {
  it('同名無標記不合併；書名編號 2、3…', () => {
    expect(nextDailyWriteBookTitle([])).toBe('來自日日寫');
    expect(nextDailyWriteBookTitle(['來自日日寫'])).toBe('來自日日寫 2');
    expect(nextDailyWriteBookTitle(['來自日日寫', '來自日日寫 2'])).toBe('來自日日寫 3');
  });

  it('有標記的採最早建立；改書名也找得到；沒有標記回 null', () => {
    const books = [
      { key: 'a', title: '來自日日寫', createdAtMs: 5, marked: false },
      { key: 'b', title: '我改過名了', createdAtMs: 20, marked: true },
      { key: 'c', title: '來自日日寫 2', createdAtMs: 10, marked: true },
    ];
    expect(pickDailyWriteBook(books)?.key).toBe('c');
    expect(pickDailyWriteBook([books[0]!])).toBeNull();
  });
});

describe('WO-145 目錄短句', () => {
  it('沒有略過只寫新增；有略過才寫略過；不寫 0 字篇', () => {
    expect(dailyWriteArrivalToast(3, 0)).toBe('已放進「來自日日寫」：新增 3 章');
    expect(dailyWriteArrivalToast(2, 1)).toBe('已放進「來自日日寫」：新增 2 章，略過 1 篇沒改過的');
    expect(dailyWriteArrivalToast(0, 2)).toBe('這次沒有新增章，傳來的文章之前都已經放進「來自日日寫」了');
    expect(dailyWriteArrivalToast(1, 0)).not.toContain('空白');
  });
});
