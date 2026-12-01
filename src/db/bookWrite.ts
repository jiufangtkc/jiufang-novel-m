import type { ChapterNode } from '../data/demo';
import type { ManuscriptVersion } from '../domain/manuscriptVersions';
import type { TrashItem } from '../domain/trash';
import type { BookMetaWritable } from './bookMeta';
import { reconcileDailyWriteOnSave } from './dailyWriteReconcile';
import type { DailyWriteWritable } from './dailyWriteMeta';
import { writeFileProject, type FileCard, type FileLog, type FileProjectInfo } from './projectFile';
import type { TransferEvent } from './transferMeta';
import { openMemoryDb } from './wasmDb';

/**
 * WO-100：在既有位元組（沒有就從空白庫）上差異寫入這份稿子，回傳新位元組。
 * 沿用原資料庫再差異寫入，未知表與未知欄留著；匯入事件與正文同一筆交易寫入。
 *
 * WO-147：從 library.ts 搬出來，讓背景執行緒（bookWriteWorker）可以只載入這一小塊，不必帶進整個資料層。
 * 函式本身與原本逐字相同。
 */
export async function writeBookBytes(
  base: Uint8Array | null | undefined,
  info: FileProjectInfo,
  tree: ChapterNode[],
  cards: FileCard[],
  logs: FileLog[],
  importEvents?: Readonly<Record<string, TransferEvent>>,
  exportEvents?: Readonly<Record<string, TransferEvent>>,
  bookMeta?: BookMetaWritable,
  trashItems?: readonly TrashItem[],
  chapterVersions?: readonly ManuscriptVersion[],
  dailyWrite?: DailyWriteWritable,
  /** WO-145 返工：本分頁看過的章 id；有傳時，別的分頁剛從日日寫追加的章不會被舊目錄刪掉。 */
  knownChapterIds?: ReadonlySet<string>,
): Promise<Uint8Array> {
  const db = await openMemoryDb(base ?? new Uint8Array());
  try {
    let writeTree = tree;
    let writeDailyWrite = dailyWrite;
    if (!dailyWrite) {
      const reconciled = reconcileDailyWriteOnSave(db.sql, tree, knownChapterIds);
      writeTree = reconciled.tree;
      writeDailyWrite = reconciled.dailyWrite;
    }
    writeFileProject(
      db.sql,
      info,
      writeTree,
      cards,
      logs,
      importEvents,
      exportEvents,
      bookMeta,
      trashItems,
      chapterVersions,
      writeDailyWrite,
    );
    return db.exportBytes();
  } finally {
    db.close();
  }
}

export type WriteBookBytesArgs = Parameters<typeof writeBookBytes>;
