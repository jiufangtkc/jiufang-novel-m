import type { ChapterNode } from '../data/demo';
import type { DailyWriteWritable, DailyWriteWorkRecord } from './dailyWriteMeta';
import { readDailyWriteData } from './dailyWriteMeta';
import { readChapterIdTree, readChapterSubtrees, readFileProject, type ChapterIdNode } from './projectFile';
import type { Sql } from './sql';

/**
 * WO-145 第一輪返工：一般存檔（沒有傳入 dailyWrite）時，讓「來自日日寫」的章與來源紀錄保持一致。
 *
 * 情境：作家的寫作分頁 A 握著舊目錄；另一個分頁 B 剛從日日寫收下新章並寫好紀錄。
 * A 隨後存檔時，若照舊目錄寫，會把 B 追加的章刪掉、紀錄卻留著，同一篇再傳會被誤判「沒改過」。
 *
 * 規則（只看日日寫紀錄指到的章，不碰其他章的行為）：
 * 1. 紀錄指到的章在稿內存在、本次目錄卻沒有，而且「這個分頁從沒看過這個章」（不在 knownChapterIds），
 *    代表是別的分頁剛收下的 → 把那一章原樣補回目錄最末，不刪。
 * 2. 這個分頁看過、本次目錄卻沒有 → 作家刪的，照辦。
 * 3. 最後目錄裡找不到的章，其來源紀錄一併移除，確保紀錄與目錄一致（章不在，同篇再傳不再被略過）。
 */

/** 日日寫收下時產生的章 id 標記（見 dailyWriteApply.ts：`<書鍵>-dw-<時間>-<序號>`）。 */
const DW_ID_MARK = '-dw-';

interface IdNode {
  id: string;
  children?: readonly IdNode[];
}

function collectIds(nodes: readonly IdNode[], into = new Set<string>()): Set<string> {
  for (const node of nodes) {
    into.add(node.id);
    if (node.children?.length) collectIds(node.children, into);
  }
  return into;
}

function findNode(nodes: readonly ChapterNode[], id: string): ChapterNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    const inner = node.children ? findNode(node.children, id) : null;
    if (inner) return inner;
  }
  return null;
}

export function reconcileDailyWriteOnSave(
  sql: Sql,
  tree: ChapterNode[],
  knownChapterIds: ReadonlySet<string> | undefined,
): { tree: ChapterNode[]; dailyWrite?: DailyWriteWritable } {
  const current = readDailyWriteData(sql);
  if (current.kind !== 'ok' || current.records.length === 0) return { tree };

  const present = collectIds(tree);

  let nextTree = tree;
  if (knownChapterIds) {
    // 第二輪返工：同一篇連傳多次時，紀錄只指向最新章，較早的日日寫章也要保住。
    // 除了紀錄指到的章，稿內 id 含日日寫標記（-dw-）、本分頁從沒看過、本次目錄又沒有的章，一併補回。
    // WO-147 M3：先只讀章的代號與上下層（不讀正文），找出要補回的章；真的有才把那幾章完整讀出來。
    let stored: readonly ChapterIdNode[];
    let fullTree: ChapterNode[] | null = null;
    try {
      stored = readChapterIdTree(sql);
    } catch {
      // 讀不到精簡目錄（很舊的檔案）就退回完整讀取，行為與 0.12.0 相同。
      fullTree = readFileProject(sql).tree;
      stored = fullTree as unknown as ChapterIdNode[];
    }
    const restoredIds: string[] = [];
    const recordTargets = new Set(current.records.map((r) => r.latestChapterId).filter(Boolean));
    const consider = (node: ChapterIdNode) => {
      if (present.has(node.id) || knownChapterIds.has(node.id)) return;
      restoredIds.push(node.id);
      collectIds([node], present);
    };
    const walk = (nodes: readonly ChapterIdNode[]) => {
      for (const node of nodes) {
        if (
          !present.has(node.id) &&
          !knownChapterIds.has(node.id) &&
          (node.id.includes(DW_ID_MARK) || recordTargets.has(node.id))
        ) {
          consider(node);
          continue;
        }
        if (node.children?.length) walk(node.children);
      }
    };
    // 依稿內原本的出現順序補回（先收到的在前），紀錄指到的章與 -dw- 章一視同仁。
    walk(stored);
    if (restoredIds.length > 0) {
      const restored = fullTree
        ? restoredIds.flatMap((id) => {
            const found = findNode(fullTree!, id);
            return found ? [found] : [];
          })
        : readChapterSubtrees(sql, stored, restoredIds);
      if (restored.length > 0) nextTree = [...tree, ...restored];
    }
  }

  const kept: DailyWriteWorkRecord[] = current.records.filter(
    (record) => !record.latestChapterId || present.has(record.latestChapterId),
  );
  if (kept.length === current.records.length) return { tree: nextTree };
  return { tree: nextTree, dailyWrite: { records: kept } };
}
