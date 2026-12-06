import { findNode, updateNode, type ChapterNode } from '../data/demo';
import type { KeyValueStore } from '../domain/outline';

/**
 * WO-147 必修 1 第二輪：從檔案開的書，切章／回目錄時「同步」留下離開那一章的復原副本。
 *
 * 整本書的寫入是非同步的（通常走背景執行緒），頁面若在寫完前被收回，重開會看到舊內容。
 * 這裡把離開的那一章最新正文同步寫進裝置瀏覽器暫存（localStorage，不是 .db、不改存檔結構）；
 * 要等整本寫入真的成功、而且寫入的狀態涵蓋這份副本，才清掉。重開時副本會套回正文。
 * 可以同時留好幾章（以「稿子＋章」為鍵，互不覆蓋）。
 */
export const PENDING_DRAFTS_KEY = 'jiufang-novel-m.pending-drafts.v1';

export interface PendingDraft {
  projectId: string;
  chapterId: string;
  text: string;
  /** 留下這份副本的時間（毫秒）。重開時跟正文框草稿（live draft）的時間比，較新的那份才算數；舊資料沒有就當 0。 */
  at?: number;
  /** 這一次開啟 App 的代號：整本寫入成功時，只清本分頁自己的副本，以及本分頁啟動時已套回的舊副本；其他分頁留的不動。 */
  session: string;
  /** 本次開啟內的遞增序號：寫入開始時的序號 ≥ 副本序號，代表那次寫入的狀態已含這份文字。 */
  seq: number;
}

const SESSION = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
let seqCounter = 0;

/** 目前的序號。整本寫入「開始」時取一次，成功後用它清副本。 */
export function currentDraftSeq(): number {
  return seqCounter;
}

export function loadPendingDrafts(store: KeyValueStore): PendingDraft[] {
  const raw = store.getItem(PENDING_DRAFTS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PendingDraft =>
        Boolean(item) &&
        typeof item.projectId === 'string' &&
        typeof item.chapterId === 'string' &&
        typeof item.text === 'string' &&
        typeof item.session === 'string' &&
        typeof item.seq === 'number',
    );
  } catch {
    return [];
  }
}

function save(store: KeyValueStore, drafts: readonly PendingDraft[]): void {
  store.setItem(PENDING_DRAFTS_KEY, drafts.length === 0 ? '' : JSON.stringify(drafts));
}

/** 同步留下一份副本；同一稿同一章只留最新的一份，其他章不動。寫不進去（空間不足等）就丟出例外讓呼叫端處理。 */
export function rememberPendingDraft(
  store: KeyValueStore,
  draft: { projectId: string; chapterId: string; text: string; at?: number },
): void {
  seqCounter += 1;
  const others = loadPendingDrafts(store).filter(
    (item) => !(item.projectId === draft.projectId && item.chapterId === draft.chapterId),
  );
  save(store, [
    ...others,
    {
      projectId: draft.projectId,
      chapterId: draft.chapterId,
      text: draft.text,
      at: draft.at ?? Date.now(),
      session: SESSION,
      seq: seqCounter,
    },
  ]);
}

/**
 * 同一稿同一章同時有離章副本與正文框草稿時，誰比較新？
 * 只有正文框草稿的時間「晚於」離章副本，才用正文框草稿；沒有離章副本也用正文框草稿。
 */
export function liveDraftIsNewer(
  drafts: readonly PendingDraft[],
  live: { projectId: string; chapterId: string; at: number },
): boolean {
  const same = drafts.find((item) => item.projectId === live.projectId && item.chapterId === live.chapterId);
  return !same || live.at > (same.at ?? 0);
}

/** 這個分頁啟動時載入、而且已經套回章節樹的舊副本。同一份副本以「稿子＋章＋session＋序號」認定。 */
const appliedAtStartup: PendingDraft[] = [];

function sameDraft(a: PendingDraft, b: PendingDraft): boolean {
  return (
    a.projectId === b.projectId && a.chapterId === b.chapterId && a.session === b.session && a.seq === b.seq
  );
}

/** 啟動時，這一批副本裡「真的套回這本稿子章節樹」的那幾份（找不到的章不算）。 */
export function draftsAppliedTo(
  nodes: ChapterNode[],
  drafts: readonly PendingDraft[],
  projectId: string,
): PendingDraft[] {
  return drafts.filter((draft) => draft.projectId === projectId && Boolean(findNode(nodes, draft.chapterId)));
}

/** 記下這個分頁啟動時已套回的副本；之後整本寫入成功，這幾份才算被涵蓋、可以清。 */
export function noteAppliedPendingDrafts(drafts: readonly PendingDraft[]): void {
  for (const draft of drafts) {
    if (!appliedAtStartup.some((item) => sameDraft(item, draft))) appliedAtStartup.push(draft);
  }
}

/**
 * 整本寫入成功後呼叫，只清這個分頁自己的東西：
 * 1. 本分頁自己留的、序號 ≤ 寫入開始序號的副本；
 * 2. 本分頁啟動時已套回這本稿子的舊副本（副本沒被別的分頁換成新的才算）。
 * 其他分頁留下的副本一律保留，之後才留下的副本也保留。
 */
export function clearCoveredDrafts(store: KeyValueStore, projectId: string, startSeq: number): void {
  const all = loadPendingDrafts(store);
  const kept = all.filter(
    (item) =>
      !(
        item.projectId === projectId &&
        ((item.session === SESSION && item.seq <= startSeq) || appliedAtStartup.some((a) => sameDraft(a, item)))
      ),
  );
  if (kept.length !== all.length) save(store, kept);
}

/** 刪稿時用：清掉屬於這幾個稿子代號的離章副本，其他稿的副本原樣保留。 */
export function removePendingDraftsOf(store: KeyValueStore, projectIds: readonly string[]): void {
  const ids = new Set(projectIds);
  const all = loadPendingDrafts(store);
  const kept = all.filter((item) => !ids.has(item.projectId));
  if (kept.length !== all.length) save(store, kept);
}

/**
 * 重開時，把離章副本與正文框草稿（live draft）併進這本稿子的章節樹。
 * - 先套離章副本；同一章正文框草稿較新才再蓋上去（livePicked）。
 * - 正文框草稿屬於這本、這章，但離章副本較新（liveObsolete）：草稿已沒用，可以清。
 */
export function recoverDraftsIntoTree(
  tree: ChapterNode[],
  pending: readonly PendingDraft[],
  live: { projectId: string; chapterId: string; text: string; at: number } | null,
  projectId: string,
): { tree: ChapterNode[]; livePicked: boolean; liveObsolete: boolean } {
  let next = applyPendingDrafts(tree, pending, projectId);
  if (!live || live.projectId !== projectId || !findNode(next, live.chapterId)) {
    return { tree: next, livePicked: false, liveObsolete: false };
  }
  if (!liveDraftIsNewer(pending, live)) return { tree: next, livePicked: false, liveObsolete: true };
  next = updateNode(next, live.chapterId, (node) => ({ ...node, content: live.text }));
  return { tree: next, livePicked: true, liveObsolete: false };
}

/** 重開時把這本稿子的副本套回章節樹（找不到的章略過）。 */
export function applyPendingDrafts(
  nodes: ChapterNode[],
  drafts: readonly PendingDraft[],
  projectId: string,
): ChapterNode[] {
  let next = nodes;
  for (const draft of drafts) {
    if (draft.projectId !== projectId || !findNode(next, draft.chapterId)) continue;
    next = updateNode(next, draft.chapterId, (node) => ({ ...node, content: draft.text }));
  }
  return next;
}
