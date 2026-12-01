import { writeBookBytes, type WriteBookBytesArgs } from './bookWrite';

/**
 * WO-147 M1：把「整本暫存」的重活（開記憶體資料庫、差異寫入、匯出位元組）放到背景執行緒，
 * 不佔用打字這一條線。
 *
 * - 沒有 Worker（測試、很舊的瀏覽器）、資料不適合複製、背景執行緒出錯或太久沒回應：
 *   一律退回在原處做，結果與原本完全相同，字不會丟。
 * - 寫入內容與規則不變（仍是 writeBookBytes；只寫有改的章是 writeFileProject 原本的差異寫入）。
 */

interface Pending {
  resolve: (bytes: Uint8Array) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export const BACKGROUND_WRITE_TIMEOUT_MS = 60_000;

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAll(error: unknown): void {
  for (const [, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(error);
  }
  pending.clear();
}

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    const created = new Worker(new URL('./bookWriteWorker.ts', import.meta.url), { type: 'module' });
    created.onmessage = (event: MessageEvent<{ id: number; bytes?: Uint8Array; error?: string }>) => {
      const entry = pending.get(event.data.id);
      if (!entry) return;
      pending.delete(event.data.id);
      clearTimeout(entry.timer);
      if (event.data.bytes) entry.resolve(event.data.bytes);
      else entry.reject(new Error(event.data.error ?? 'background write failed'));
    };
    created.onerror = () => {
      workerBroken = true;
      worker = null;
      created.terminate();
      failAll(new Error('background worker failed'));
    };
    worker = created;
    return created;
  } catch {
    workerBroken = true;
    return null;
  }
}

/**
 * 物件上有「不可列舉的存取器」（讀檔時為了保留空值欄位而掛的）時，結構化複製會把它丟掉，
 * 這種資料不送背景，一律在原處寫。
 */
export function hasHiddenAccessors(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasHiddenAccessors);
  const own = Object.getOwnPropertyNames(value);
  if (own.length !== Object.keys(value).length) return true;
  for (const key of own) {
    const inner = (value as Record<string, unknown>)[key];
    if (inner && typeof inner === 'object' && !(inner instanceof Uint8Array) && !(inner instanceof Set)) {
      if (hasHiddenAccessors(inner)) return true;
    }
  }
  return false;
}

export async function writeBookBytesInBackground(...args: WriteBookBytesArgs): Promise<Uint8Array> {
  const target = getWorker();
  if (!target || hasHiddenAccessors(args[1]) || hasHiddenAccessors(args[2])) {
    return writeBookBytes(...args);
  }
  const id = nextId++;
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('background write timeout'));
      }, BACKGROUND_WRITE_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      try {
        target.postMessage({ id, args });
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        reject(error);
      }
    });
  } catch {
    return writeBookBytes(...args);
  }
}
