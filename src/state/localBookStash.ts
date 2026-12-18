import type { DemoProject } from '../data/demo';
import { LOCAL_STORAGE_FALLBACK_HINT } from '../copy/manuscriptVersionCopy';
import { isBookRemoved } from '../db/removedBooks';
import { isBuiltinSampleBook } from '../domain/builtinSampleBook';
import { clearCoveredDrafts, currentDraftSeq } from '../editor/pendingDrafts';
import {
  forgetLocalIndexEntry,
  isLocalSpaceStored,
  markLocalSpaceStored,
  unmarkLocalSpaceStored,
} from '../domain/localBookMigration';
import { saveProjectsChanged, type KeyValueStore } from '../domain/outline';
import type { Action, SampleState } from './sampleStore';

/**
 * WO-150 決-4：新稿（還沒存成檔案）的暫存改走 App 空間。
 *
 * - 新稿一建立／每次停筆暫存，就把整本寫進 App 空間（OPFS＋IndexedDB 備援）；
 *   localStorage 的 outline.v1 只留小索引，不再放整本正文。
 * - 寫入成功才登記為「已搬進 App 空間」並縮小 outline.v1；失敗就保留完整寫法（退回舊路徑）並明確提示，
 *   不會把失敗當成已暫存成功。
 * - 這些稿子仍然不是 origin: 'file'，畫面照舊顯示「還沒存成檔案」。
 */

/** 把整本稿子寫進 App 空間。寫不進去必須丟錯。 */
export interface LocalSpaceStash {
  write(project: DemoProject, state: SampleState): Promise<void>;
  /** 讀回核對：App 空間裡這本稿存在，且章節數與正文字數和記憶體裡的一致。 */
  verify?(project: DemoProject): Promise<boolean>;
  /** 匯入失敗時盡力把剛寫進去的副本拿掉（不碰其他稿）。 */
  discard?(projectId: string): Promise<void>;
}

let activeStash: LocalSpaceStash | null = null;

/** 由 SampleProvider 啟用；測試與沒有 App 空間的環境維持 null（沿用舊的 localStorage 暫存）。 */
export function setLocalSpaceStash(stash: LocalSpaceStash | null): void {
  activeStash = stash;
}

export function getLocalSpaceStash(): LocalSpaceStash | null {
  return activeStash;
}

/** 這個物件版本已成功寫進 App 空間（沒變的稿子不重寫）。 */
const lastWritten = new Map<string, DemoProject>();
/**
 * 寫進去那一刻 .db 帶的匯入事件集合。匯入事件不在稿子物件裡（在 state.importEvents），
 * 事件變了（例如書內匯入 10 秒結算）稿子物件沒變，也要重寫一次，.db 副本才不會少一筆事件。
 */
const lastWrittenEvents = new Map<string, unknown>();
/** 已經跟使用者說過「暫存可能不穩」的稿子（同一本只說一次）。 */
const fallbackNoticed = new Set<string>();

/** 測試用。 */
export function resetLocalBookStashMemory(): void {
  lastWritten.clear();
  lastWrittenEvents.clear();
  fallbackNoticed.clear();
}

/** 記下這個版本已寫進 App 空間（遷移成功後用）。 */
export function noteLocalBookWritten(project: DemoProject): void {
  lastWritten.set(project.id, project);
}

/**
 * WO-150 返工 2：離開頁面的暫存寫完後，能不能升格成檔案稿（升格後 outline.v1 不再放這本）。
 * - 本來就是檔案稿、內建範例書、或已讀回核對並登記過：可以。
 * - 沒有核對函式（沒有啟用 App 空間的舊路徑）：維持舊行為，可以。
 * - 其餘（全新稿第一次、遷移核對失敗過的舊稿）：核對成功才可以；不符或丟錯一律不可以。
 */
export async function canPromoteAfterLeaveFlush(
  project: DemoProject,
  verify: ((project: DemoProject) => Promise<boolean>) | undefined,
): Promise<boolean> {
  if (project.origin === 'file' || isBuiltinSampleBook(project) || isLocalSpaceStored(project.id)) {
    return true;
  }
  if (!verify) return true;
  try {
    return await verify(project);
  } catch {
    return false;
  }
}

export interface LocalStashResult {
  /** 同步那一步（outline.v1）是否寫成功。 */
  syncOk: boolean;
  /** 全部寫完之後的結果：true＝這次的內容已確實暫存（App 空間，或退回 localStorage 成功）。 */
  done: Promise<boolean>;
}

function localsOf(projects: readonly DemoProject[]): DemoProject[] {
  return projects.filter((project) => project.origin !== 'file' && !isBookRemoved(project.id));
}

export function stashLocalProjects(input: {
  store: KeyValueStore;
  projects: readonly DemoProject[];
  getState: () => SampleState;
  /** 非同步寫完要重寫索引時，取當下最新的稿子清單（避免用舊內容蓋掉新內容）。 */
  getLatestProjects?: () => readonly DemoProject[];
  activeProjectId: string | null;
  stash: LocalSpaceStash;
  dispatch: (action: Action) => void;
  onStashResult: (projectId: string, ok: boolean, showToastOnFirstFail: boolean) => void;
  nowMs?: number;
}): LocalStashResult {
  const { store, stash } = input;
  // 已升格成檔案稿（正文由檔案稿暫存流程負責）的代號，不再需要小索引。
  for (const project of input.projects) {
    if (project.origin === 'file') forgetLocalIndexEntry(project.id);
  }
  const locals = localsOf(input.projects);
  const active = input.projects.find((project) => project.id === input.activeProjectId);
  const activeLocal = active && active.origin !== 'file' ? active : undefined;

  // 同步先寫一次 outline.v1：已搬進 App 空間的只寫小索引，還沒搬的先維持完整寫法（短窗保護）。
  let syncOk = true;
  try {
    saveProjectsChanged(store, locals);
  } catch {
    syncOk = false;
  }

  const report = (ok: boolean) => {
    if (!activeLocal) return;
    if (ok) {
      input.dispatch({
        type: 'record-auto-save',
        projectId: activeLocal.id,
        atMs: input.nowMs ?? Date.now(),
      });
      input.onStashResult(activeLocal.id, true, false);
    } else {
      input.onStashResult(activeLocal.id, false, true);
    }
  };

  const state = input.getState();
  const candidates = locals.filter(
    (project) =>
      !isBuiltinSampleBook(project) &&
      (lastWritten.get(project.id) !== project ||
        (lastWrittenEvents.has(project.id) && lastWrittenEvents.get(project.id) !== state.importEvents)),
  );
  if (candidates.length === 0) {
    report(syncOk);
    return { syncOk, done: Promise.resolve(syncOk) };
  }
  // 這次寫入用的狀態是「現在」取的；之後才留下的離章副本不屬於它，成功後只清序號不超過這個值的副本。
  const draftSeqAtStart = currentDraftSeq();
  const done = (async (): Promise<boolean> => {
    const results = await Promise.all(
      candidates.map(async (project) => {
        // 還沒登記為「已搬進 App 空間」的稿子（全新稿第一次暫存、遷移核對失敗過的舊稿）：
        // 寫入後必須讀回核對成功，才登記並縮小 outline.v1；已登記的稿子不必每次重讀整本。
        const needsVerify = !isLocalSpaceStored(project.id);
        try {
          await stash.write(project, state);
          if (needsVerify && stash.verify && !(await stash.verify(project))) {
            throw new Error('讀回核對不符');
          }
          try {
            clearCoveredDrafts(store, project.id, draftSeqAtStart);
          } catch {
            // 清不掉就留著，重開時套回相同文字不會有害。
          }
          lastWritten.set(project.id, project);
          lastWrittenEvents.set(project.id, state.importEvents);
          markLocalSpaceStored(project.id);
          fallbackNoticed.delete(project.id);
          return { id: project.id, ok: true };
        } catch {
          lastWritten.delete(project.id);
          lastWrittenEvents.delete(project.id);
          unmarkLocalSpaceStored(project.id);
          return { id: project.id, ok: false };
        }
      }),
    );
    const failedIds = results.filter((item) => !item.ok).map((item) => item.id);

    // 寫完再存一次 outline.v1：成功的縮成小索引；失敗的維持完整寫法（退回舊路徑）。
    let fallbackOk = true;
    try {
      saveProjectsChanged(store, localsOf(input.getLatestProjects?.() ?? input.projects));
    } catch {
      fallbackOk = false;
    }

    const noticeIds = failedIds.filter((id) => !fallbackNoticed.has(id));
    if (failedIds.length > 0 && fallbackOk && noticeIds.length > 0) {
      for (const id of noticeIds) fallbackNoticed.add(id);
      input.dispatch({ type: 'toast', message: LOCAL_STORAGE_FALLBACK_HINT });
    }

    const activeFailed = activeLocal ? failedIds.includes(activeLocal.id) : false;
    // 已確實寫進 App 空間的不受 outline.v1 重寫結果影響；退回舊路徑的要看 localStorage 有沒有寫成功。
    const ok = failedIds.length === 0 ? true : fallbackOk;
    report(activeLocal ? (activeFailed ? fallbackOk : true) : ok);
    return activeLocal ? (activeFailed ? fallbackOk : true) : ok;
  })();
  return { syncOk, done };
}
