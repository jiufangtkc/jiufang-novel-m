/**
 * WO-180：「連動設定」的本機設定。
 *
 * - 所有連動開關預設關閉（九方 2026-12-17 定案）；只有存成 '1' 才算開啟。
 * - 只存在這個瀏覽器（localStorage），不寫進會傳到電腦版的 .db。
 * - 薄接收頁與主 App 同源，讀到的是同一把鍵。
 * - 這個檔不 import React，薄接收頁才不會被拖進主程式；React 用的 hook 在 useReceiveDailyWrite.ts。
 */

export const LINK_RECEIVE_STORAGE_KEY = 'jiufang-novel-m.link-receive-daily-write.v1';
export const LINK_SOURCE_ID_STORAGE_KEY = 'jiufang-novel-m.link-source-id.v1';

type Reader = Pick<Storage, 'getItem'>;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): Store | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** 沒存過、讀不到、存了怪值，都當作關閉。 */
export function readReceiveDailyWrite(store: Reader | null = storage()): boolean {
  try {
    return store?.getItem(LINK_RECEIVE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

const listeners = new Set<() => void>();

/**
 * 寫入開關。回傳 true 代表真的存進本機儲存；存不進去回 false，畫面要照實際儲存值顯示，
 * 不可假裝已切換。成功或失敗都通知同一分頁的訂閱者（失敗時讓畫面回到實際值）。
 */
export function writeReceiveDailyWrite(on: boolean, store: Store | null = storage()): boolean {
  let saved = false;
  try {
    if (store) {
      store.setItem(LINK_RECEIVE_STORAGE_KEY, on ? '1' : '0');
      saved = readReceiveDailyWrite(store) === on;
    }
  } catch {
    saved = false;
  }
  for (const listener of listeners) listener();
  return saved;
}

/** 永遠讀實際儲存的值（不另外快取），所以別的分頁改了、這裡一讀就是新的。 */
export function receiveDailyWriteSnapshot(): boolean {
  return readReceiveDailyWrite();
}

/**
 * 訂閱開關變化：同一分頁的寫入（自訂同步）＋其他分頁的 `storage` 事件。
 * key 為 null 代表整個儲存被清空，也要重讀。
 */
export function subscribeReceiveDailyWrite(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === LINK_RECEIVE_STORAGE_KEY) listener();
  };
  const target = typeof window !== 'undefined' ? window : null;
  target?.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    target?.removeEventListener('storage', onStorage);
  };
}

const SOURCE_ID_PATTERN = /^novel-m:[a-z0-9]{12}$/;

function randomHex12(): string {
  const bytes = new Uint8Array(6);
  try {
    globalThis.crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 這個裝置固定使用的匿名來源碼 `novel-m:<12 位隨機碼>`（不含個人資訊、帳號或書名）。
 * 第一次匯出時才產生並記下；存不進去就每次現產（仍符合格式）。
 */
export function getOrCreateSourceId(store: Store | null = storage()): string {
  try {
    const saved = store?.getItem(LINK_SOURCE_ID_STORAGE_KEY);
    if (saved && SOURCE_ID_PATTERN.test(saved)) return saved;
  } catch {
    // 讀不到就重產。
  }
  const created = `novel-m:${randomHex12()}`;
  try {
    store?.setItem(LINK_SOURCE_ID_STORAGE_KEY, created);
  } catch {
    // 存不進去：這次先用，下次再產。
  }
  return created;
}
