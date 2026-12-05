import type { DemoProject } from '../data/demo';
import { createBrowserTargetStore } from '../db/browserTargetStore';
import { removeBook } from '../db/library';
import { forgetOpenFile } from '../db/openFileMemory';
import { markBookRemoved, unmarkBookRemoved } from '../db/removedBooks';
import { bookArchive } from '../db/chapterArchive';
import { removeOutlineEntries, type KeyValueStore } from '../domain/outline';
import { clearStoredWritingCardsView } from '../domain/writingCards';
import { LIVE_DRAFT_KEY, loadLiveDraft } from '../editor/liveDraft';
import { removePendingDraftsOf } from '../editor/pendingDrafts';
import { overviewPrefsKey } from '../screens/overviewPrefs';
import { treePlaceKey } from '../screens/treeScroll';
import { forgetProjectsInDeviceRecord } from './deviceSaveRecord';
import {
  EXPORT_EVENTS_KEY,
  IMPORT_EVENTS_KEY,
  readExportEvents,
  readImportEvents,
  withoutProject,
} from './importEvents';
import { forgetNavMemory } from './navMemory';
import { REMOVE_FROM_DEVICE_FAILED, REMOVE_FROM_DEVICE_LEFTOVERS } from '../copy/userFacing';
import type { Action } from './sampleStore';

/**
 * WO-116：首頁最近清單按「刪掉」之後，把這份稿子從這個裝置拿掉。
 *
 * 只刪 App 自己管理的東西（瀏覽器本機儲存裡這份稿子的鍵、App 空間 OPFS／IndexedDB 裡這個鍵的副本），
 * 以稿子代號判斷，不以書名批次刪；絕不碰使用者另存在「檔案」或別處的 .db。
 */

/** 這份稿子在 App 裡用到的代號：稿子代號與 App 空間副本鍵（升格成檔案後兩者可能不同）。 */
export function deviceKeysOf(project: Pick<DemoProject, 'id' | 'dbKey'>): string[] {
  return [...new Set([project.id, project.dbKey].filter((key): key is string => Boolean(key)))];
}

type RemovableStore = KeyValueStore & { removeItem?(key: string): void };

function dropKey(store: RemovableStore, key: string): void {
  if (typeof store.removeItem === 'function') store.removeItem(key);
  else store.setItem(key, '');
}

/**
 * 清掉瀏覽器本機儲存裡屬於這幾個代號的內容（同步）。其他稿子的資料一律保留。
 * 任何一步寫不進去都會丟錯（其餘步驟仍會試完）。
 */
export function removeLocalStorageDataOf(store: RemovableStore, ids: readonly string[]): void {
  const failures: unknown[] = [];
  const attempt = (run: () => void) => {
    try {
      run();
    } catch (error) {
      failures.push(error);
    }
  };
  const idSet = new Set(ids);

  // 本機稿子清單：只拿掉這份；最後一份也要寫入空陣列。
  // WO-150：直接處理原始清單（完整稿與小索引都認），其他稿的索引不會被一起弄丟。
  attempt(() => removeOutlineEntries(store, ids));
  // 即時草稿：核對稿子代號，只有屬於目標稿才清。
  attempt(() => {
    const draft = loadLiveDraft(store);
    if (draft && idSet.has(draft.projectId)) dropKey(store, LIVE_DRAFT_KEY);
  });
  // 裝置紀錄：saveMeta／logsById／goalById／startedById／tourGoalById。
  attempt(() => forgetProjectsInDeviceRecord(store, ids));
  // 匯入、匯出事件對這份稿子代號的對應。
  attempt(() => {
    for (const id of ids) {
      const imports = readImportEvents(store);
      const nextImports = withoutProject(imports, id);
      if (nextImports !== imports) store.setItem(IMPORT_EVENTS_KEY, JSON.stringify(nextImports));
      const exports = readExportEvents(store);
      const nextExports = withoutProject(exports, id);
      if (nextExports !== exports) store.setItem(EXPORT_EVENTS_KEY, JSON.stringify(nextExports));
    }
  });
  // 離章備份（裡面是整章正文）：只拿掉這幾個代號的項目，其他稿的備份原樣保留。
  attempt(() => removePendingDraftsOf(store, ids));
  // 每本書自己的位置記憶、卡片草稿、目錄位置、卡片閱讀位置、總覽偏好。
  for (const id of ids) {
    attempt(() => dropKey(store, overviewPrefsKey(id)));
    attempt(() => forgetNavMemory(id, store));
    attempt(() => dropKey(store, treePlaceKey(id)));
    // clearStoredWritingCardsView 內部會吞掉刪除錯誤（編輯畫面等其他呼叫端要維持這樣）；
    // 這裡把錯誤記下來，結束後算進「沒清完」，才不會誤報全清完。
    attempt(() => {
      let removeError: unknown = null;
      clearStoredWritingCardsView(id, {
        getItem: (key) => store.getItem(key),
        setItem: (key, value) => store.setItem(key, value),
        removeItem: (key) => {
          try {
            dropKey(store, key);
          } catch (error) {
            removeError = error;
            throw error;
          }
        },
      });
      if (removeError) throw removeError;
    });
  }
  if (failures.length > 0) throw failures[0] instanceof Error ? failures[0] : new Error('無法清掉這個裝置上的暫存');
}

/**
 * 刪稿的三種結果：
 * - complete：全部清完。
 * - leftovers：稿子主體已刪（App 空間副本與本機稿子清單都拿掉了），但其餘暫存有一項以上沒清完。
 * - body-failed：主體沒刪成；已登記的「已刪除」會取消，稿子照舊可用。
 */
export type RemoveFromDeviceResult = 'complete' | 'leftovers' | 'body-failed';

/**
 * 從這個裝置刪掉一份稿子。
 * 順序：先登記（擋住進行中的讀取與寫回）→ 刪 App 空間副本（最容易失敗，失敗就整體中止、本機儲存原封不動）
 * → 從本機稿子清單拿掉這一份（到這裡算主體已刪）→ 清其餘暫存，清不掉的只記下來，不中止。
 */
export async function removeProjectFromDevice(input: {
  project: Pick<DemoProject, 'id' | 'dbKey'>;
  store: RemovableStore | null;
  /** 測試可替換；預設刪 App 空間（OPFS 與 IndexedDB 備援）裡該鍵的副本。 */
  removeCopy?: (key: string) => Promise<void>;
  /** 測試可替換；預設清理 IndexedDB file-targets 裡的殘留檔案把手。 */
  removeTarget?: (key: string) => Promise<void>;
  /** WO-150：測試可替換；預設只清 IndexedDB jiufang-novel-m-versions 裡這個代號的舊封存（不刪整個資料庫）。 */
  removeArchive?: (key: string) => Promise<void>;
}): Promise<RemoveFromDeviceResult> {
  const ids = deviceKeysOf(input.project);
  const removeCopy = input.removeCopy ?? removeBook;
  const removeArchive = input.removeArchive ?? ((key: string) => bookArchive.remove(key));
  const removeTarget =
    input.removeTarget ??
    // 沒有 IndexedDB 的環境本來就沒有殘留檔案把手，不算清不掉。
    ((key: string) =>
      typeof indexedDB === 'undefined' ? Promise.resolve() : (createBrowserTargetStore().remove?.(key) ?? Promise.resolve()));
  for (const id of ids) markBookRemoved(id);
  try {
    for (const id of ids) await removeCopy(id);
    if (input.store) removeOutlineEntries(input.store, ids);
  } catch {
    for (const id of ids) unmarkBookRemoved(id);
    return 'body-failed';
  }
  // 主體已刪。以下任何一項沒清完，都只算「還有一小部分暫存」。
  let leftovers = false;
  if (input.store) {
    try {
      removeLocalStorageDataOf(input.store, ids);
    } catch {
      leftovers = true;
    }
  }
  for (const id of ids) {
    forgetOpenFile(id);
    try {
      await removeTarget(id);
    } catch {
      leftovers = true;
    }
    try {
      await removeArchive(id);
    } catch {
      leftovers = true;
    }
  }
  return leftovers ? 'leftovers' : 'complete';
}

/**
 * 畫面用的刪稿動作：依結果決定清單與提示。
 * - 主體沒刪成：稿子留在清單，跳原句，回 false。
 * - 主體已刪：稿子從清單拿掉（跟全部清完一樣）；其餘暫存沒清完時再多跳一句照實說。回 true，WO-143 取代流程可接著往下走。
 */
export async function removeProjectAndAnnounce(
  input: Parameters<typeof removeProjectFromDevice>[0] & { dispatch: (action: Action) => void },
): Promise<boolean> {
  const { dispatch, ...removal } = input;
  const result = await removeProjectFromDevice(removal);
  if (result === 'body-failed') {
    dispatch({ type: 'toast', message: REMOVE_FROM_DEVICE_FAILED });
    return false;
  }
  dispatch({ type: 'remove-project', id: input.project.id });
  if (result === 'leftovers') dispatch({ type: 'toast', message: REMOVE_FROM_DEVICE_LEFTOVERS });
  return true;
}
