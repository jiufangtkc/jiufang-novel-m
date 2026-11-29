import type { ChapterNode } from '../data/demo';
import { DEFAULT_PROJECT_CATEGORY_ORDER_RAW } from '../data/demoCards';
import {
  nextDailyWriteBookTitle,
  normalizeLineBreaks,
  pickDailyWriteBook,
  planDailyWriteReceive,
  type DailyWriteWork,
} from '../domain/dailyWriteReceive';
import { projectSaveFilename } from '../domain/exportFilename';
import { readNewBookGoal } from '../state/newBookGoal';
import { isDailyWriteMarked, type DailyWriteWorkRecord } from './dailyWriteMeta';
import { generateUuidV4 } from './extensionMeta';
import { loadStoredBooks, saveBookBytes, type ImportedBook, type StoredBookMark } from './library';
import type { FileProjectInfo } from './projectFile';

/**
 * WO-145：把已暫存的日日寫文章放進「來自日日寫」那一本（沒有就建立），每篇一章。
 * - 尋書以稿內來源標記為準，不看書名；改書名仍進同一本；同名無標記另建「來自日日寫 2」。
 * - 新章只追加在目錄最末，不改舊章正文、章名、進度、排序；不跑 splitChapters。
 * - 寫入走既有 App 空間（OPFS ＋ IndexedDB 備援），同一筆交易寫正文與來源附加表。
 * - 零新章且已有這一本時完全不寫檔。
 */

export type ApplyOutcome =
  | {
      kind: 'applied';
      /** 要進入目錄的稿子；沒有這本也沒有新章時為 null。 */
      projectId: string | null;
      added: number;
      skippedUnchanged: number;
      createdBook: boolean;
    }
  | { kind: 'failed'; reason: 'no-space' | 'write-failed' };

export interface ApplyDeps {
  loadBooks: () => Promise<ImportedBook[]>;
  saveBook: typeof saveBookBytes;
  nowMs: () => number;
  bookGoal: () => number;
}

export function defaultApplyDeps(): ApplyDeps {
  return {
    loadBooks: () => loadStoredBooks(),
    saveBook: saveBookBytes,
    nowMs: () => Date.now(),
    bookGoal: () => readNewBookGoal(),
  };
}

function chapterTitles(nodes: readonly ChapterNode[], into: string[] = []): string[] {
  for (const node of nodes) {
    into.push(node.title);
    if (node.children?.length) chapterTitles(node.children, into);
  }
  return into;
}

function allNodeIds(nodes: readonly ChapterNode[], into = new Set<string>()): Set<string> {
  for (const node of nodes) {
    into.add(node.id);
    if (node.children?.length) allNodeIds(node.children, into);
  }
  return into;
}

function isQuotaError(error: unknown): boolean {
  return Boolean(error) && typeof error === 'object' && (error as { name?: unknown }).name === 'QuotaExceededError';
}

export async function applyDailyWriteWorks(
  works: readonly DailyWriteWork[],
  deps: ApplyDeps = defaultApplyDeps(),
): Promise<ApplyOutcome> {
  try {
    const books = await deps.loadBooks();
    const chosenCandidate = pickDailyWriteBook(
      books.map((book) => ({
        key: book.key,
        title: book.title,
        createdAtMs: book.bookCreatedAtMs ?? 0,
        marked: isDailyWriteMarked(book.dailyWrite),
      })),
    );
    const existing = chosenCandidate ? books.find((book) => book.key === chosenCandidate.key) ?? null : null;

    const records = new Map<string, DailyWriteWorkRecord>();
    if (existing?.dailyWrite?.kind === 'ok') {
      for (const record of existing.dailyWrite.records) records.set(record.sourceWorkId, record);
    }
    const baseTree: ChapterNode[] = existing ? existing.tree : [];
    const plan = planDailyWriteReceive(works, records, chapterTitles(baseTree));

    if (plan.additions.length === 0) {
      return {
        kind: 'applied',
        projectId: existing ? existing.key : null,
        added: 0,
        skippedUnchanged: plan.skippedUnchanged,
        createdBook: false,
      };
    }

    const nowMs = deps.nowMs();
    const takenKeys = new Set(books.map((book) => book.key));
    const usedIds = allNodeIds(baseTree);
    const base = existing ? existing.key : (() => {
      let ms = nowMs;
      while (takenKeys.has(`p-${ms}`)) ms += 1;
      return `p-${ms}`;
    })();

    let sequence = 0;
    const newNodes: ChapterNode[] = plan.additions.map((addition): ChapterNode => {
      let id: string;
      do {
        sequence += 1;
        id = `${base}-dw-${nowMs.toString(36)}-${sequence}`;
      } while (usedIds.has(id));
      usedIds.add(id);
      records.set(addition.work.sourceWorkId, {
        sourceWorkId: addition.work.sourceWorkId,
        latestChapterId: id,
        localDate: addition.work.localDate,
        titleAtImport: addition.work.title ?? '',
        payloadFingerprint: addition.fingerprint,
        importedAtMs: nowMs,
      });
      return {
        id,
        type: 'file',
        title: addition.chapterTitle,
        progress: 'Draft',
        content: normalizeLineBreaks(addition.work.body),
      };
    });
    const tree = [...baseTree, ...newNodes];
    const dailyWrite = { records: [...records.values()] };

    if (existing) {
      const mark: StoredBookMark = {
        titleInFile: existing.titleInFile,
        hasExternalFile: existing.hasExternalFile,
        titleSavePending: existing.titleSavePending,
        ...(existing.bookUuid ? { bookUuid: existing.bookUuid } : {}),
        ...(existing.bookCreatedAtMs ? { bookCreatedAtMs: existing.bookCreatedAtMs } : {}),
        ...(existing.originBookUuid !== undefined ? { originBookUuid: existing.originBookUuid } : {}),
        ...(typeof existing.bookMetaPersisted === 'boolean' ? { bookMetaPersisted: existing.bookMetaPersisted } : {}),
      };
      await deps.saveBook(
        existing.key,
        existing.filename,
        existing.title,
        existing.info,
        tree,
        existing.cards,
        existing.logs,
        mark,
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        dailyWrite,
      );
      return {
        kind: 'applied',
        projectId: existing.key,
        added: newNodes.length,
        skippedUnchanged: plan.skippedUnchanged,
        createdBook: false,
      };
    }

    const title = nextDailyWriteBookTitle(books.map((book) => book.title));
    const bookUuid = generateUuidV4();
    const info: FileProjectInfo = {
      title,
      logline: '',
      currentTheme: '',
      globalFontFamily: '',
      globalFontSize: 12,
      editorFontFamily: '',
      editorFontSize: 16,
      targetWordCount: deps.bookGoal(),
      dailyTargetWordCount: 1000,
      categoryOrder: DEFAULT_PROJECT_CATEGORY_ORDER_RAW,
      expandedCategories: null,
      categoriesMeta: '{}',
      // 傳完只回目錄，不記住任何一章。
      lastOpenedNodeId: null,
      lastCursorPosition: 0,
    };
    const mark: StoredBookMark = {
      titleInFile: null,
      hasExternalFile: false,
      titleSavePending: null,
      bookUuid,
      bookCreatedAtMs: nowMs,
      originBookUuid: null,
      bookMetaPersisted: true,
    };
    await deps.saveBook(
      base,
      projectSaveFilename(title),
      title,
      info,
      tree,
      [],
      [],
      mark,
      true,
      undefined,
      undefined,
      { bookUuid, createdAtMs: nowMs, originBookUuid: null },
      undefined,
      undefined,
      dailyWrite,
    );
    return {
      kind: 'applied',
      projectId: base,
      added: newNodes.length,
      skippedUnchanged: plan.skippedUnchanged,
      createdBook: true,
    };
  } catch (error) {
    return { kind: 'failed', reason: isQuotaError(error) ? 'no-space' : 'write-failed' };
  }
}
