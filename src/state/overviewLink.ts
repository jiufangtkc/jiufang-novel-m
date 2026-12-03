/**
 * WO-149：俯瞰模式改事件連章的唯一出口。
 *
 * - 只呼叫既有的 `actions.updateCard(projectId, cardId, { chapterId })`，不新增寫表路徑；
 * - 送出前用 `planLink` 驗證目標仍是存在的「章」（不得是卷或幕）；
 * - 事件卡若有未存草稿（navMemory 的 CardDraft.chapterId），同步成最新連結，避免草稿存檔時把連結改回去。
 */
import type { ChapterNode } from '../data/demo';
import {
  planLink,
  resolveUndo,
  type LinkPlan,
  type LinkSnapshot,
  type UndoDecision,
} from '../domain/overview';
import type { TimelineCardInput } from '../domain/timeline';
import { getCardDraft, saveCardDraft, type NavMemoryStore } from './navMemory';

/** 事件卡在 store 目前的卡片裡已經不存在（例如剛被刪掉），所以沒有送出。 */
export type ApplyLinkResult = LinkPlan | { readonly ok: false; readonly reason: 'card-missing' };

export interface OverviewLinkActions {
  updateCard: (projectId: string, cardId: string, patch: { chapterId: string | null }) => void;
}

/** 該事件卡有未存草稿時，把草稿裡的連章改成最新值；沒有草稿不動。回傳是否有同步。 */
export function syncDraftChapterId(
  projectId: string,
  cardId: string,
  chapterId: string | null,
  store?: NavMemoryStore | null,
): boolean {
  const draft = getCardDraft(projectId, cardId, store);
  if (!draft) return false;
  if ((draft.chapterId ?? null) === chapterId && draft.chapterId !== undefined) return false;
  saveCardDraft(projectId, cardId, { ...draft, chapterId }, store);
  return true;
}

/** 連到這章／取消連結／移到這章。通過驗證才寫入；回傳計畫（含復原快照）。 */
export function applyChapterLink(
  actions: OverviewLinkActions,
  projectId: string,
  cards: readonly TimelineCardInput[],
  nodes: readonly ChapterNode[],
  cardId: string,
  targetChapterId: string | null,
  store?: NavMemoryStore | null,
  storeCards?: readonly { readonly id: string }[],
): ApplyLinkResult {
  const plan = planLink(cards, nodes, cardId, targetChapterId);
  if (!plan.ok) return plan;
  // 送出前確認事件卡真的在 store 目前的卡片裡；不在就不呼叫 updateCard（store 會直接忽略，畫面卻會誤報成功）。
  if (storeCards && !storeCards.some((card) => card.id === cardId)) return { ok: false, reason: 'card-missing' };
  actions.updateCard(projectId, cardId, plan.patch);
  syncDraftChapterId(projectId, cardId, plan.patch.chapterId, store);
  return plan;
}

/** 復原最近一次連結變更；事件在這段時間被別處改過或已不在就放棄，不覆蓋較新的修改。 */
export function applyUndoLink(
  actions: OverviewLinkActions,
  projectId: string,
  cards: readonly TimelineCardInput[],
  nodes: readonly ChapterNode[],
  snapshot: LinkSnapshot,
  store?: NavMemoryStore | null,
): UndoDecision {
  const decision = resolveUndo(cards, nodes, snapshot);
  if (decision.action === 'restore') {
    actions.updateCard(projectId, snapshot.cardId, { chapterId: decision.chapterId });
    syncDraftChapterId(projectId, snapshot.cardId, decision.chapterId, store);
  }
  return decision;
}
