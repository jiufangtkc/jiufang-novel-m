import type { DiskFile } from '../db/fileTarget';
import { sha256Hex } from '../db/fingerprint';
import type { ImportedBook } from '../db/library';

/**
 * WO-177：開稿比對電腦上的原檔（純流程；瀏覽器、狀態、對話框都由呼叫端注入）。
 * 原則：只要不確定，就停下來問或不動，絕不默默覆蓋這個裝置上的稿子。
 * - quiet（點最近開啟的稿子）：已有讀取權限才比對；沒權限只回 needs-permission，不跳瀏覽器授權窗；沒記住原檔就什麼都不做。
 * - manual（按「檢查稿件更新」）：沒權限就請求讀取權限；沒記住原檔就問要不要現在選檔。
 */
export type FileCheckMode = 'quiet' | 'manual';

export type BothChoice = 'keep' | 'save-as-then-replace' | 'replace' | 'cancel';

export type FileCheckOutcome =
  | { kind: 'up-to-date'; localDirty: boolean }
  | { kind: 'replaced' }
  | { kind: 'kept-local' }
  | { kind: 'cancelled' }
  /** quiet 專用：已記住原檔但還沒允許讀取。 */
  | { kind: 'needs-permission' }
  /** quiet 專用：沒記住原檔，照舊開稿、不提示。 */
  | { kind: 'nothing-to-check' }
  | { kind: 'not-found' }
  | { kind: 'permission-denied' }
  | { kind: 'unsaved-new' }
  | { kind: 'read-failed' }
  | { kind: 'replace-failed' };

export interface FileCheckUi {
  /** 情境 B：原檔變了、本機沒有未存的改動。 */
  confirmReplace(): Promise<boolean>;
  /** 情境 C：兩邊都有改。 */
  chooseBoth(): Promise<BothChoice>;
  /** 情境 C 選「換掉」的二次確認。 */
  confirmDiscard(): Promise<boolean>;
  /** 情境 D：還沒記住原檔，問要不要現在選。 */
  askPickFile(): Promise<boolean>;
  /** 跳系統選檔；使用者取消回 null。 */
  pickFile(): Promise<DiskFile | null>;
}

export interface FileCheckDeps {
  mode: FileCheckMode;
  /** 這份稿子記住的原檔把手；沒有為 null。 */
  file: DiskFile | null;
  /** 這份稿子是不是從檔案開進來的（false＝在編輯器裡新建、還沒存成檔案）。 */
  hasExternalFile: boolean;
  /** 上次記住的原檔指紋；沒有為 null。 */
  baseline: string | null;
  /** 這個裝置上有沒有還沒存回檔案的改動。拋錯或判斷不出來時由實作回 true。 */
  isLocalDirty(): boolean;
  /** 沒有基準指紋時：原檔內容和這個裝置上的稿子是否一致。無法確認要回 false 或拋錯。 */
  sameContentAsLocal(bytes: Uint8Array): Promise<boolean>;
  /** 確認內容一致後，補寫基準指紋。 */
  rememberBaseline(file: DiskFile, fingerprint: string): Promise<void>;
  /** 情境 C：先走另存專案流程。使用者取消或失敗回 false。 */
  saveAs(): Promise<boolean>;
  /** 換成原檔內容（先留本機備份；失敗要丟錯，且不動這個裝置上的稿子）。 */
  replaceWith(input: { bytes: Uint8Array; file: DiskFile; fingerprint: string; discardingLocal: boolean }): Promise<void>;
  ui: FileCheckUi;
}

async function readPermission(file: DiskFile, request: boolean): Promise<'granted' | 'prompt' | 'denied'> {
  try {
    if (!request) return await (file.queryReadPermission ?? file.queryPermission).call(file);
    return await (file.requestReadPermission ?? file.requestPermission).call(file);
  } catch {
    return 'denied';
  }
}

function errorName(error: unknown): string {
  return typeof error === 'object' && error !== null && 'name' in error ? String((error as { name: unknown }).name) : '';
}

export async function runFileUpdateCheck(deps: FileCheckDeps): Promise<FileCheckOutcome> {
  const { ui } = deps;
  let file = deps.file;
  let picked = false;
  if (!file) {
    if (!deps.hasExternalFile) return deps.mode === 'quiet' ? { kind: 'nothing-to-check' } : { kind: 'unsaved-new' };
    if (deps.mode === 'quiet') return { kind: 'nothing-to-check' };
    if (!(await ui.askPickFile())) return { kind: 'cancelled' };
    file = await ui.pickFile();
    if (!file) return { kind: 'cancelled' };
    picked = true;
  } else if ((await readPermission(file, false)) !== 'granted') {
    if (deps.mode === 'quiet') return { kind: 'needs-permission' };
    if ((await readPermission(file, true)) !== 'granted') return { kind: 'permission-denied' };
  }

  let bytes: Uint8Array;
  try {
    bytes = await file.read();
  } catch (error) {
    const name = errorName(error);
    if (name === 'NotFoundError') return { kind: 'not-found' };
    if (name === 'NotAllowedError' || name === 'SecurityError') return { kind: 'permission-denied' };
    return { kind: 'read-failed' };
  }
  if (bytes.byteLength === 0) return { kind: 'read-failed' };
  const fingerprint = sha256Hex(bytes);

  // 剛選的檔不能拿舊把手的基準比；舊紀錄沒有基準指紋時，也要先和這個裝置上的稿子比內容。
  const baseline = picked ? null : deps.baseline;
  if (baseline) {
    if (baseline === fingerprint) return { kind: 'up-to-date', localDirty: safeDirty(deps) };
  } else {
    let same = false;
    try {
      same = await deps.sameContentAsLocal(bytes);
    } catch {
      same = false; // 無法確認：一律走確認視窗
    }
    if (same) {
      await deps.rememberBaseline(file, fingerprint);
      return { kind: 'up-to-date', localDirty: safeDirty(deps) };
    }
  }

  const replace = async (discardingLocal: boolean): Promise<FileCheckOutcome> => {
    try {
      await deps.replaceWith({ bytes, file: file as DiskFile, fingerprint, discardingLocal });
      return { kind: 'replaced' };
    } catch {
      return { kind: 'replace-failed' };
    }
  };

  if (!safeDirty(deps)) {
    if (!(await ui.confirmReplace())) return { kind: 'cancelled' };
    return replace(false);
  }
  const choice = await ui.chooseBoth();
  if (choice === 'keep') return { kind: 'kept-local' };
  if (choice === 'cancel') return { kind: 'cancelled' };
  if (choice === 'save-as-then-replace') {
    // 另存取消或失敗就停手，絕不覆蓋這個裝置上的稿子。
    if (!(await deps.saveAs())) return { kind: 'cancelled' };
    return replace(false);
  }
  if (!(await ui.confirmDiscard())) return { kind: 'cancelled' };
  return replace(true);
}

function safeDirty(deps: Pick<FileCheckDeps, 'isLocalDirty'>): boolean {
  try {
    return deps.isLocalDirty();
  } catch {
    return true; // 判斷不出來：一律當作有改動
  }
}

type ReadState = { kind: string } | undefined;

/** 只有「沒有」或「讀得出來」算可靠；比檔案新的版本、壞掉的附加表一律無法確認。 */
function reliable(read: ReadState): boolean {
  return read === undefined || read.kind === 'absent' || read.kind === 'ok';
}

const okPart = <T, K extends string>(read: unknown, key: K, fallback: T): T => {
  const value = read && typeof read === 'object' ? (read as Record<string, unknown>)[key] : undefined;
  return (value === undefined ? fallback : value) as T;
};

/** WO-177：兩份稿子在語意上是不是同一份內容（比解析後的資料，不比 SQLite 位元組）。無法確認一律 false。 */
export function sameBookContent(
  file: ImportedBook,
  local: ImportedBook,
  localMark: { bookUuid?: string; bookMetaPersisted?: boolean; reads?: ReadonlyArray<ReadState> },
): boolean {
  const fileReads: ReadState[] = [file.bookMeta, file.trash, file.chapterVersions, file.dailyWrite, file.transfer, file.timeline];
  if (!fileReads.every(reliable)) return false;
  if (!(localMark.reads ?? []).every(reliable)) return false;
  if (!reliable(local.bookMeta) || !reliable(local.timeline)) return false;
  if (localMark.bookMetaPersisted && file.bookMetaPersisted && localMark.bookUuid !== file.bookUuid) return false;
  const strip = (info: ImportedBook['info']) => {
    const { rawColumns: _raw, ...rest } = info;
    return rest;
  };
  const view = (book: ImportedBook) =>
    JSON.stringify([
      book.tree,
      strip(book.info),
      book.cards,
      book.logs,
      okPart(book.transfer, 'importEvents', {}),
      okPart(book.transfer, 'exportEvents', {}),
      okPart(book.trash, 'items', []),
      okPart(book.chapterVersions, 'versions', []),
      okPart(book.dailyWrite, 'records', []),
    ]);
  return view(file) === view(local);
}
