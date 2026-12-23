/**
 * WO-173：正文寫作區自己的復原／重做紀錄（純邏輯，不碰畫面、不碰存檔格式）。
 *
 * 紀錄是「整段正文的快照＋游標」的堆疊：
 * - 連續逐字輸入、連續逐字刪除，在 MERGE_MS 內合併成同一步，不會打一字復原一次。
 * - 換行、貼上、一次刪多字、選取後改寫、程式改寫正文（全形標點、補全、找與取代、版本還原）各自獨立一步。
 * - 組字（IME）期間呼叫端不要記；組字送出後那一次才記，所以不會有半成品。
 * - 每個節點（書＋章）各用一份；換節點就重新開始，不會把別章的字復原到這一章。
 */

export const UNDO_MAX_STEPS = 100;
export const UNDO_MERGE_MS = 800;
/** 一次刪超過這麼多字就算「刪較多字」，獨立成一步。 */
export const UNDO_BULK_DELETE_CHARS = 3;
/** 非輸入法一次冒出超過這麼多字（補全、符號組合等），獨立成一步。 */
export const UNDO_BULK_INSERT_CHARS = 2;

export interface UndoEntry {
  text: string;
  start: number;
  end: number;
  /** 走到這一步的那次改動原本就不計入今日字數（例如版本還原）；復原與重做要守同樣的規則。 */
  uncounted?: true;
  /** 這一步是「用成對符號包住既有文字」：undo／redo 時要告訴刪稿收集與字數統計，整段字還在，只是多了兩個符號。 */
  wrap?: { left: string; right: string };
  /**
   * WO-178：這一步的改動曾自動收進刪稿暫存。記下暫存項目與當時從今日字數排除的字數，
   * 復原這一步時（不論隔多久、中間改過什麼）才能同步撤回暫存並還原字數；重做會重新收進並換成新的識別碼。
   */
  trash?: TrashBinding;
  /**
   * WO-178 第 2 輪：這一步是「原生復原把前一步的刪稿暫存撤回」。
   * 之後編輯器復原回到前一步會補回暫存；從那一步重做跨到這一步時，要依紀錄同步撤回補回的暫存（不受 15 秒限制）。
   */
  restoresTrash?: true;
}

/** 重建同一筆刪稿暫存所需的原始內容（不靠前後文 diff 猜測）。 */
export interface TrashSnapshot {
  deletedText: string;
  wordCount: number;
  beforeAnchor: string;
  afterAnchor: string;
  charOffset: number;
}

export interface TrashBinding {
  /** 目前對應的暫存項目；null＝這筆暫存已撤回（復原或舊路徑），字數排除也已抵銷。 */
  itemId: string | null;
  /** 當時從今日字數排除的字數變化（負數＝刪掉的字）。 */
  wordDelta: number;
  snapshot: TrashSnapshot;
}

export type EditKind = 'insert' | 'delete' | 'break';
export type EditSource = 'type' | 'composition' | 'paste' | 'program';

/** 前後兩段字去掉共同開頭與結尾，剩下的就是這次動到的地方。 */
function changedPart(before: string, after: string) {
  const limit = Math.min(before.length, after.length);
  let head = 0;
  while (head < limit && before[head] === after[head]) head += 1;
  let tail = 0;
  while (
    tail < limit - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail += 1;
  }
  return {
    removed: before.slice(head, before.length - tail),
    inserted: after.slice(head, after.length - tail),
  };
}

/** 判斷這次改動是可以合併的逐字輸入／逐字刪除，還是要獨立一步。 */
export function classifyEdit(before: string, after: string, source: EditSource): EditKind {
  if (source === 'paste' || source === 'program') return 'break';
  const { removed, inserted } = changedPart(before, after);
  if (inserted.includes('\n') || removed.includes('\n')) return 'break';
  if (removed && inserted) return 'break';
  if (inserted) {
    if (source === 'composition') return 'insert';
    return [...inserted].length > UNDO_BULK_INSERT_CHARS ? 'break' : 'insert';
  }
  if (removed) return [...removed].length > UNDO_BULK_DELETE_CHARS ? 'break' : 'delete';
  return 'break';
}

export interface UndoHistoryOptions {
  max?: number;
  mergeMs?: number;
  now?: () => number;
}

export function createUndoHistory(options: UndoHistoryOptions = {}) {
  const max = options.max ?? UNDO_MAX_STEPS;
  const mergeMs = options.mergeMs ?? UNDO_MERGE_MS;
  const now = options.now ?? (() => Date.now());
  let key: string | null = null;
  let entries: UndoEntry[] = [];
  let index = -1;
  let lastKind: EditKind = 'break';
  let lastAt = 0;
  /** 復原／重做之後，下一次輸入一律另起一步。 */
  let sealed = true;

  const reset = (text: string, start = text.length, end = start) => {
    entries = [{ text, start, end }];
    index = 0;
    lastKind = 'break';
    lastAt = 0;
    sealed = true;
  };

  return {
    /** 換節點（或第一次開）就重新開始；同一個節點重複呼叫不動。 */
    bind(nextKey: string, text: string) {
      if (key === nextKey && index >= 0) return;
      key = nextKey;
      reset(text);
    },
    /** 正文被外面換掉（開新稿、換書）時，從目前這份字重新開始。 */
    reset,
    get key() {
      return key;
    },
    current(): UndoEntry | null {
      return index >= 0 ? entries[index] : null;
    },
    canUndo: () => index > 0,
    canRedo: () => index >= 0 && index < entries.length - 1,
    size: () => entries.length - 1,
    /**
     * 記一次改動。before 是動手之前的游標，記在上一步上，
     * 復原之後游標就回到動手的地方。回傳是否真的有記（字沒變就不記）。
     */
    record(
      text: string,
      start: number,
      end: number,
      kind: EditKind,
      before?: { start: number; end: number },
      uncounted = false,
      wrap?: { left: string; right: string },
    ): boolean {
      if (index < 0) {
        reset(text, start, end);
        return true;
      }
      const top = entries[index];
      if (top.text === text) {
        top.start = start;
        top.end = end;
        return false;
      }
      const at = now();
      // WO-178：已綁刪稿暫存的那一步不與後續編輯合併，免得合併時新建的 UndoEntry 遺失綁定
      const canMerge =
        !top.trash && !top.restoresTrash && !sealed && kind !== 'break' && kind === lastKind && at - lastAt <= mergeMs && index > 0;
      lastAt = at;
      lastKind = kind;
      sealed = kind === 'break';
      if (canMerge) {
        entries[index] = { text, start, end };
        entries.length = index + 1;
        return true;
      }
      if (before) {
        top.start = before.start;
        top.end = before.end;
      }
      entries.length = index + 1;
      const entry: UndoEntry = { text, start, end };
      if (uncounted) entry.uncounted = true;
      if (wrap) entry.wrap = { left: wrap.left, right: wrap.right };
      entries.push(entry);
      if (entries.length > max + 1) entries.shift();
      index = entries.length - 1;
      return true;
    },
    /** 把目前這一步的游標改成最終位置（符號列插入完才把游標移到成對符號中間）。 */
    setSelection(start: number, end: number) {
      const top = index >= 0 ? entries[index] : null;
      if (top) {
        top.start = start;
        top.end = end;
      }
    },
    /** 下一次 undo／redo 要走的那一步，原本是不是不計入今日字數；要在呼叫 undo／redo 之前問。 */
    peekUncounted(direction: 'undo' | 'redo'): boolean {
      const step = direction === 'undo' ? entries[index] : entries[index + 1];
      return Boolean(step?.uncounted);
    },
    /** 下一次 undo／redo 要走的那一步，是不是「包選取」；要在呼叫 undo／redo 之前問。 */
    peekWrap(direction: 'undo' | 'redo'): { left: string; right: string } | null {
      const step = direction === 'undo' ? entries[index] : entries[index + 1];
      return step?.wrap ?? null;
    },
    /** WO-178：把剛自動收進刪稿暫存的項目綁在目前這一步（字要對得上才綁，避免綁到別步）。 */
    bindTrash(text: string, binding: TrashBinding) {
      const top = index >= 0 ? entries[index] : null;
      if (top && top.text === text) top.trash = { ...binding, snapshot: { ...binding.snapshot } };
    },
    /** WO-178：舊撤回路徑撤回了某筆暫存時，解除所有綁著它的紀錄（只改 itemId，保留重做用的內容）。 */
    releaseTrash(itemId: string): boolean {
      let released = false;
      for (const entry of entries) {
        if (entry.trash?.itemId === itemId) {
          entry.trash.itemId = null;
          released = true;
        }
      }
      return released;
    },
    /** WO-178：把目前這一步標成「撤回了前一步的刪稿暫存」（原生復原救回正文後呼叫）。 */
    markRestoresTrash() {
      const top = index >= 0 ? entries[index] : null;
      if (top) top.restoresTrash = true;
    },
    /** WO-178：下一次 redo 要抵達的那一步，是不是「撤回前一步刪稿暫存」的那一步；要在呼叫 redo 之前問。 */
    peekRestoresTrash(): boolean {
      return Boolean(entries[index + 1]?.restoresTrash);
    },
    /** WO-178：目前這一步的前一步正文（重建暫存時當作刪前原文）；沒有就回 null。 */
    previousText(): string | null {
      return index > 0 ? entries[index - 1].text : null;
    },
    /** 往前一步；沒有就回 null。 */
    undo(): UndoEntry | null {
      if (index <= 0) return null;
      index -= 1;
      sealed = true;
      return entries[index];
    },
    redo(): UndoEntry | null {
      if (index < 0 || index >= entries.length - 1) return null;
      index += 1;
      sealed = true;
      return entries[index];
    },
  };
}

export type UndoHistory = ReturnType<typeof createUndoHistory>;
