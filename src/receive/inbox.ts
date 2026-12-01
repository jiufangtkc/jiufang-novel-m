import type { DailyWriteWork } from '../domain/dailyWriteReceive';

/**
 * WO-145：日日寫傳送的暫存收件匣。
 * 獨立的 IndexedDB（不是既有的 jiufang-novel-m，也不借用 files），薄接收頁寫入、主 App 消化。
 * 這個檔只放資料存取，不 import sql.js 或任何大型模組，薄接收頁才不會被拖重。
 */

export const INBOX_DB_NAME = 'jiufang-novel-m-daily-write-inbox';
export const INBOX_DB_VERSION = 1;
export const INBOX_STORE = 'transfers';

export type InboxStatus = 'pending' | 'applied' | 'rejected';

export interface InboxRecord {
  transferId: string;
  receivedAt: number;
  sentAt: string | null;
  projectTitle: string | null;
  works: DailyWriteWork[];
  status: InboxStatus;
}

export interface InboxStore {
  put(record: InboxRecord): Promise<void>;
  get(transferId: string): Promise<InboxRecord | null>;
  remove(transferId: string): Promise<void>;
}

/** 記憶體版（測試用）。 */
export function createMemoryInbox(): InboxStore & { size(): number } {
  const map = new Map<string, InboxRecord>();
  return {
    async put(record) {
      map.set(record.transferId, structuredClone(record));
    },
    async get(transferId) {
      const found = map.get(transferId);
      return found ? structuredClone(found) : null;
    },
    async remove(transferId) {
      map.delete(transferId);
    },
    size: () => map.size,
  };
}

function openInboxDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(INBOX_DB_NAME, INBOX_DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(INBOX_STORE)) {
        db.createObjectStore(INBOX_STORE, { keyPath: 'transferId' });
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error('打不開收件匣'));
    open.onblocked = () => reject(new Error('收件匣被占用'));
  });
}

/** 寫入要等交易真正完成（oncomplete）才算成功，不是 request 成功就算。 */
function transact<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(INBOX_STORE, mode);
    let result: T;
    const req = run(tx.objectStore(INBOX_STORE));
    req.onsuccess = () => {
      result = req.result;
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error ?? req.error ?? new Error('收件匣寫入失敗'));
    tx.onabort = () => reject(tx.error ?? new Error('收件匣寫入中止'));
  });
}

export function createIndexedDbInbox(factory: IDBFactory = indexedDB): InboxStore {
  return {
    async put(record) {
      const db = await openInboxDb(factory);
      try {
        await transact(db, 'readwrite', (store) => store.put(record));
      } finally {
        db.close();
      }
    },
    async get(transferId) {
      const db = await openInboxDb(factory);
      try {
        const found = await transact(db, 'readonly', (store) => store.get(transferId));
        return (found as InboxRecord | undefined) ?? null;
      } finally {
        db.close();
      }
    },
    async remove(transferId) {
      const db = await openInboxDb(factory);
      try {
        await transact(db, 'readwrite', (store) => store.delete(transferId));
      } finally {
        db.close();
      }
    },
  };
}
