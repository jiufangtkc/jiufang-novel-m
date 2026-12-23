import type { TrashBinding, UndoHistory } from '../screens/editorUndoHistory';
import type { LastAutoTrash, TrashCapturePayload, TrashCaptureTracker } from './trashCapture';

/**
 * WO-178：刪稿暫存與正文復原紀錄的「單一事實來源」（純邏輯，hook 與測試共用）。
 *
 * 每次自動收進刪稿暫存，就把「暫存識別碼＋當時排除的字數＋重建所需的原文」綁在那一步的復原紀錄上。
 * binding.itemId 非 null ＝ 這筆暫存存在、字數排除已套用；null ＝ 已撤回、已抵銷。
 * 任何路徑（編輯器復原、舊的原生復原補底追蹤）撤回時都先把 itemId 設回 null，
 * 所以同一筆暫存最多撤回一次、pendingUncountedDelta 最多抵銷一次。
 */
export interface TrashUndoSyncDeps {
  history: UndoHistory;
  tracker: TrashCaptureTracker;
  chapterId: string;
  /** 建立刪稿項目；回傳識別碼，沒收成（唯讀、已滿）回 null。 */
  capture: (payload: TrashCapturePayload) => string | null;
  /** 從刪稿暫存移除（項目已被手動刪掉或放回時，呼叫端應當作沒事）。 */
  remove: (itemId: string) => void;
  /** 調整今日字數排除量（對應 pendingUncountedDelta += delta）。 */
  addExcluded: (delta: number) => void;
  now: () => number;
}

export function createTrashUndoSync(deps: TrashUndoSyncDeps) {
  const { history, tracker, chapterId } = deps;

  const retractBinding = (binding: TrashBinding) => {
    const itemId = binding.itemId;
    if (!itemId) return;
    binding.itemId = null;
    tracker.forget(itemId);
    deps.addExcluded(-binding.wordDelta);
    deps.remove(itemId);
  };

  return {
    /** 一般編輯（含選取貼上）自動收進暫存後：綁在這一步、套用字數排除、交給舊路徑追蹤。 */
    captured(next: string, itemId: string, payload: TrashCapturePayload) {
      deps.addExcluded(payload.deletionWordDelta);
      tracker.rememberAutoTrash(itemId, chapterId, payload);
      history.bindTrash(next, {
        itemId,
        wordDelta: payload.deletionWordDelta,
        snapshot: {
          deletedText: payload.deletedText,
          wordCount: payload.wordCount,
          beforeAnchor: payload.beforeAnchor,
          afterAnchor: payload.afterAnchor,
          charOffset: payload.charOffset,
        },
      });
    },
    /** 舊路徑（原生復原／行動鍵盤補底）撤回了某筆暫存：抵銷字數並解除復原紀錄上的綁定。 */
    legacyUndone(itemId: string, prev: LastAutoTrash | null) {
      if (prev && prev.itemId === itemId) deps.addExcluded(-prev.deletionWordDelta);
      if (history.releaseTrash(itemId)) history.markRestoresTrash();
      deps.remove(itemId);
    },
    /** 編輯器復原要離開的那一步（呼叫 history.undo() 之前先取得）。 */
    departing(direction: 'undo' | 'redo' = 'undo'): TrashBinding | null {
      if (direction === 'redo') {
        // 重做跨進「原生復原撤回暫存」的那一步：離開的刪除狀態若被編輯器復原補回暫存，現在要撤回
        return history.peekRestoresTrash() ? (history.current()?.trash ?? null) : null;
      }
      return history.current()?.trash ?? null;
    },
    /** 復原離開綁著暫存的那一步：撤回暫存、抵銷字數（已撤回過就什麼都不做）。 */
    retract(binding: TrashBinding | null) {
      if (binding) retractBinding(binding);
    },
    /** 走完一步後，抵達的那一步原本收過暫存、但目前不在（重做，或復原回到刪除之後的狀態）。 */
    needsRecreate(): boolean {
      const binding = history.current()?.trash;
      return Boolean(binding && !binding.itemId);
    },
    /**
     * 以綁定記下的原文重新建立同一段刪稿暫存（新的識別碼），套用相同的字數排除。
     * textNow＝走完這一步後的正文。沒收成（暫存已滿、唯讀）就維持撤回狀態、不排除字數。
     */
    recreate(textNow: string) {
      const binding = history.current()?.trash;
      if (!binding || binding.itemId) return;
      const payload: TrashCapturePayload = {
        ...binding.snapshot,
        beforeText: history.previousText() ?? '',
        afterText: textNow,
        capturedAtMs: deps.now(),
        deletionWordDelta: binding.wordDelta,
      };
      const itemId = deps.capture(payload);
      if (!itemId) return;
      binding.itemId = itemId;
      deps.addExcluded(binding.wordDelta);
      if (payload.beforeText) tracker.rememberAutoTrash(itemId, chapterId, payload);
    },
  };
}

export type TrashUndoSync = ReturnType<typeof createTrashUndoSync>;
