import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ApplyOutcome } from '../db/dailyWriteApply';
import type { DailyWriteWork } from '../domain/dailyWriteReceive';
import { DAILY_WRITE_PLACE_RETRY, DAILY_WRITE_PLACE_RETRY_NO_SPACE } from '../copy/dailyWriteCopy';
import { createMemoryInbox, type InboxRecord } from '../receive/inbox';
import {
  DAILY_WRITE_ARRIVAL_KEY,
  arrivalPath,
  processDailyWriteTransfer,
  shouldClearTransferParam,
  stashArrival,
  takeArrival,
  transferIdFromSearch,
} from './dailyWriteArrival';

function work(id: string): DailyWriteWork {
  return { sourceWorkId: id, localDate: '2026-11-25', title: '範例：晴天', body: '今天去散步。' };
}

function pending(id = 't-1', works = [work('a')]): InboxRecord {
  return { transferId: id, receivedAt: 1, sentAt: null, projectTitle: null, works, status: 'pending' };
}

/** 既有案例都是「接收開關已開」的情境；關閉的情境在 wo180 測試檔。 */
const receiveOnProcess = (transferId: string, inbox: Parameters<typeof processDailyWriteTransfer>[1], apply?: Parameters<typeof processDailyWriteTransfer>[2]) =>
  processDailyWriteTransfer(transferId, inbox, apply, () => true);

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    setItem: (k: string, v: string) => void map.set(k, v),
    getItem: (k: string) => map.get(k) ?? null,
    removeItem: (k: string) => void map.delete(k),
    has: (k: string) => map.has(k),
  };
}

describe('WO-145 第 4 段：消化暫存與只回目錄', () => {
  it('網址只帶代號；沒有代號回 null', () => {
    expect(transferIdFromSearch('?dailyWriteTransfer=t-1')).toBe('t-1');
    expect(transferIdFromSearch('?dailyWriteTransfer=')).toBeNull();
    expect(transferIdFromSearch('')).toBeNull();
  });

  it('成功：回短句與稿子代號，暫存標成已套用並清掉正文', async () => {
    const inbox = createMemoryInbox();
    await inbox.put(pending());
    const apply = async (): Promise<ApplyOutcome> => ({
      kind: 'applied',
      projectId: 'p-9',
      added: 2,
      skippedUnchanged: 1,
      createdBook: true,
    });
    const result = await receiveOnProcess('t-1', inbox, apply);
    expect(result).toEqual({
      kind: 'done',
      arrival: { projectId: 'p-9', ok: true, message: '已放進「來自日日寫」：新增 2 章，略過 1 篇沒改過的' },
    });
    const after = (await inbox.get('t-1'))!;
    expect(after.status).toBe('applied');
    expect(after.works).toEqual([]);
  });

  it('全部都是沒改過而略過：仍進目錄並說明；不報 0 字篇', async () => {
    const inbox = createMemoryInbox();
    await inbox.put(pending());
    const result = await receiveOnProcess('t-1', inbox, async () => ({
      kind: 'applied',
      projectId: 'p-9',
      added: 0,
      skippedUnchanged: 3,
      createdBook: false,
    }));
    expect(result.kind === 'done' && result.arrival.message).toBe('這次沒有新增章，傳來的文章之前都已經放進「來自日日寫」了');
  });

  it('失敗：暫存保留（可重試），回白話說明', async () => {
    const inbox = createMemoryInbox();
    await inbox.put(pending());
    const failed = await receiveOnProcess('t-1', inbox, async () => ({ kind: 'failed', reason: 'write-failed' }));
    expect(failed).toEqual({
      kind: 'done',
      arrival: { projectId: null, ok: false, message: DAILY_WRITE_PLACE_RETRY },
    });
    expect((await inbox.get('t-1'))!.status).toBe('pending');
    expect((await inbox.get('t-1'))!.works).toHaveLength(1);

    const noSpace = await receiveOnProcess('t-1', inbox, async () => ({ kind: 'failed', reason: 'no-space' }));
    expect(noSpace.kind === 'done' && noSpace.arrival.message).toBe(DAILY_WRITE_PLACE_RETRY_NO_SPACE);
    expect(DAILY_WRITE_PLACE_RETRY_NO_SPACE).toContain('再試一次');
  });

  it('失敗後同一代號可重試：失敗保留網址代號；重試成功才標成已套用並清掉代號，之後不重複建章', async () => {
    const inbox = createMemoryInbox();
    await inbox.put(pending());
    const failed = await receiveOnProcess('t-1', inbox, async () => ({ kind: 'failed', reason: 'no-space' }));
    expect(shouldClearTransferParam(failed)).toBe(false);

    let calls = 0;
    const ok = async (): Promise<ApplyOutcome> => {
      calls += 1;
      return { kind: 'applied', projectId: 'p-9', added: 1, skippedUnchanged: 0, createdBook: true };
    };
    const retried = await receiveOnProcess('t-1', inbox, ok);
    expect(retried.kind === 'done' && retried.arrival.ok).toBe(true);
    expect(shouldClearTransferParam(retried)).toBe(true);
    expect((await inbox.get('t-1'))!.status).toBe('applied');

    // 已成功放進稿子後再開同一代號：不再套用。
    const again = await receiveOnProcess('t-1', inbox, ok);
    expect(again).toEqual({ kind: 'none' });
    expect(shouldClearTransferParam(again)).toBe(true);
    expect(calls).toBe(1);
  });

  it('主程式失敗時不清掉網址代號（取代原本不論成敗都清除）', () => {
    const source = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');
    expect(source).toMatch(/if \(shouldClearTransferParam\(result\)\) window\.history\.replaceState/);
    expect(source).not.toMatch(/^\s*window\.history\.replaceState/m);
  });

  it('已套用或找不到的代號不重複寫', async () => {
    const inbox = createMemoryInbox();
    let calls = 0;
    const apply = async (): Promise<ApplyOutcome> => {
      calls += 1;
      return { kind: 'applied', projectId: 'p', added: 1, skippedUnchanged: 0, createdBook: false };
    };
    expect(await receiveOnProcess('nope', inbox, apply)).toEqual({ kind: 'none' });
    await inbox.put({ ...pending(), works: [], status: 'applied' });
    expect(await receiveOnProcess('t-1', inbox, apply)).toEqual({ kind: 'none' });
    expect(calls).toBe(0);
  });

  it('結果一次有效：取走後再取是 null', () => {
    const storage = memoryStorage();
    stashArrival({ projectId: 'p-9', ok: true, message: '已放進「來自日日寫」：新增 1 章' }, storage);
    expect(storage.has(DAILY_WRITE_ARRIVAL_KEY)).toBe(true);
    expect(takeArrival(storage)).toEqual({ projectId: 'p-9', ok: true, message: '已放進「來自日日寫」：新增 1 章' });
    expect(takeArrival(storage)).toBeNull();
    storage.setItem(DAILY_WRITE_ARRIVAL_KEY, '壞掉的內容');
    expect(takeArrival(storage)).toBeNull();
  });

  it('導向只到目錄：/p/{id}/write，不帶章 id', () => {
    expect(arrivalPath({ projectId: 'p-9', ok: true, message: '' })).toBe('/p/p-9/write');
    expect(arrivalPath({ projectId: null, ok: false, message: '' })).toBe('/');
  });

  it('導向元件不走 manuscriptWritePath／resumeChapterId', () => {
    const source = readFileSync(new URL('../components/DailyWriteArrival.tsx', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(source).not.toMatch(/manuscriptWritePath|resumeChapterId|openManuscript/);
    const arrival = readFileSync(new URL('./dailyWriteArrival.ts', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(arrival).not.toMatch(/manuscriptWritePath|resumeChapterId|splitChapters/);
  });

  it('不碰 splitChapters／textImport，也不改 CURRENT_SCHEMA_VERSION', () => {
    for (const path of ['../db/dailyWriteApply.ts', '../domain/dailyWriteReceive.ts', '../db/dailyWriteMeta.ts']) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(source).not.toMatch(/splitChapters|textImport/);
    }
    const migrations = readFileSync(new URL('../db/migrations.ts', import.meta.url), 'utf8');
    expect(migrations).toMatch(/CURRENT_SCHEMA_VERSION\s*=\s*14/);
  });
});
