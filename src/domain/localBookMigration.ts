import type { ChapterNode, DemoProject } from '../data/demo';
import { isBuiltinSampleBook } from './builtinSampleBook';
import { countWords } from './wordCount';

/**
 * WO-150 決-4：新稿（還沒存成檔案）的整本正文放在 App 空間（OPFS＋IndexedDB 備援），
 * 瀏覽器 localStorage 的 `jiufang-novel-m.outline.v1` 只留很小的索引。
 *
 * 這個模組是純邏輯（不碰 localStorage、不碰 App 空間）：索引格式、「已搬進 App 空間」的登記、
 * 舊整本資料的遷移流程與讀回核對。實際寫入由呼叫端注入。
 */

/** 索引項目上的標記。有這個標記的項目沒有正文（nodes 為空），正文在 App 空間。 */
export const LOCAL_INDEX_MARK = 'app-space' as const;

/** outline.v1 裡一本「正文在 App 空間」的稿子留下的小索引。 */
export interface LocalBookIndexEntry {
  id: string;
  title: string;
  /** App 空間裡這本稿的鍵（新稿就是稿子代號）。 */
  dbKey: string;
  updatedLabel: string;
  shape?: 'novel' | 'single';
  bookGoal?: number;
  localSpace: typeof LOCAL_INDEX_MARK;
}

export function isLocalIndexEntry(raw: unknown): raw is LocalBookIndexEntry {
  if (!raw || typeof raw !== 'object') return false;
  const item = raw as Record<string, unknown>;
  return (
    item.localSpace === LOCAL_INDEX_MARK &&
    typeof item.id === 'string' &&
    item.id !== '' &&
    !Array.isArray(item.nodes)
  );
}

export function toLocalIndexEntry(
  project: Pick<DemoProject, 'id' | 'title' | 'dbKey' | 'updatedLabel' | 'shape' | 'bookGoal'>,
): LocalBookIndexEntry {
  return {
    id: project.id,
    title: project.title,
    dbKey: project.dbKey ?? project.id,
    updatedLabel: project.updatedLabel,
    ...(project.shape ? { shape: project.shape } : {}),
    ...(typeof project.bookGoal === 'number' ? { bookGoal: project.bookGoal } : {}),
    localSpace: LOCAL_INDEX_MARK,
  };
}

// ---- 「已搬進 App 空間」的登記（本次執行期間；只有讀回核對成功才登記） ----

const storedInSpace = new Set<string>();
/** 啟動時讀到、或寫入時留下的索引項目（供只寫索引的存檔流程保留，不必每次重新解析 localStorage）。 */
const knownIndexEntries = new Map<string, LocalBookIndexEntry>();

export function markLocalSpaceStored(id: string): void {
  storedInSpace.add(id);
}

export function unmarkLocalSpaceStored(id: string): void {
  storedInSpace.delete(id);
}

export function isLocalSpaceStored(id: string): boolean {
  return storedInSpace.has(id);
}

export function rememberLocalIndexEntries(entries: readonly LocalBookIndexEntry[]): void {
  for (const entry of entries) knownIndexEntries.set(entry.id, entry);
}

export function forgetLocalIndexEntry(id: string): void {
  knownIndexEntries.delete(id);
  storedInSpace.delete(id);
}

/** 目前記得的索引項目中，不在 excludeIds 內的那些（原樣保留，不因為這次存檔沒帶到它們就丟掉）。 */
export function preservedLocalIndexEntries(excludeIds: ReadonlySet<string>): LocalBookIndexEntry[] {
  return [...knownIndexEntries.values()].filter((entry) => !excludeIds.has(entry.id));
}

/** 測試用：清空登記。 */
export function resetLocalSpaceRegistry(): void {
  storedInSpace.clear();
  knownIndexEntries.clear();
}

/**
 * 寫進 outline.v1 的單本 JSON：已搬進 App 空間的稿子只寫小索引，其餘維持完整寫法。
 * 內建範例書永遠不走索引（它不是使用者稿）。
 */
export function serializeOutlineProject(project: DemoProject): { json: string; slim: boolean } | null {
  if (!storedInSpace.has(project.id) || isBuiltinSampleBook(project)) return null;
  const entry = toLocalIndexEntry(project);
  knownIndexEntries.set(entry.id, entry);
  return { json: JSON.stringify(entry), slim: true };
}

// ---- 遷移：舊的整本 outline.v1 → App 空間 ----

/** 是不是「還在 localStorage 放整本正文、尚未搬走」的使用者稿。 */
export function isLegacyLocalBook(project: DemoProject): boolean {
  return (
    project.origin !== 'file' &&
    !isBuiltinSampleBook(project) &&
    Array.isArray(project.nodes) &&
    project.nodes.length > 0 &&
    !storedInSpace.has(project.id)
  );
}

export interface TreeSignature {
  /** 節點（卷、章、幕）總數。 */
  nodes: number;
  /** 所有節點正文以 countWords 加總。 */
  words: number;
}

type SignatureNode = Pick<ChapterNode, 'children'> & { content?: string | null };

export function treeSignature(nodes: readonly SignatureNode[]): TreeSignature {
  let count = 0;
  let words = 0;
  const walk = (list: readonly SignatureNode[]) => {
    for (const node of list) {
      count += 1;
      if (typeof node.content === 'string') words += countWords(node.content);
      if (node.children?.length) walk(node.children);
    }
  };
  walk(nodes);
  return { nodes: count, words };
}

/** 讀回的章節樹與原本的章節數、正文字數一致才算核對成功。 */
export function sameTreeSignature(
  expected: readonly SignatureNode[],
  actual: readonly SignatureNode[],
): boolean {
  const a = treeSignature(expected);
  const b = treeSignature(actual);
  return a.nodes === b.nodes && a.words === b.words;
}

export interface MigrationResult {
  migrated: string[];
  failed: string[];
}

/**
 * 逐本把舊整本資料搬進 App 空間。
 * 每一本：先寫入、再讀回核對（verify 回 true 才算），成功才呼叫 onVerified（呼叫端在那裡登記並縮小舊鍵）；
 * 任何一步失敗（丟錯或核對不符）這一本就列入 failed、舊資料原封不動，不影響其他本。
 */
export async function migrateLegacyLocalBooks(input: {
  projects: readonly DemoProject[];
  write: (project: DemoProject) => Promise<void>;
  verify: (project: DemoProject) => Promise<boolean>;
  onVerified: (project: DemoProject) => void;
  isRemoved?: (id: string) => boolean;
}): Promise<MigrationResult> {
  const result: MigrationResult = { migrated: [], failed: [] };
  for (const project of input.projects) {
    if (!isLegacyLocalBook(project) || input.isRemoved?.(project.id)) continue;
    try {
      await input.write(project);
      const ok = await input.verify(project);
      if (!ok) {
        result.failed.push(project.id);
        continue;
      }
      input.onVerified(project);
      result.migrated.push(project.id);
    } catch {
      result.failed.push(project.id);
    }
  }
  return result;
}
