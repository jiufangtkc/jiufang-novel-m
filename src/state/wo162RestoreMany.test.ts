/**
 * WO-162：整批刪除後的整批還原、整批移動後的改稿標記與 .db 往返。只用【範例】假稿。
 */
import { describe, expect, it } from 'vitest';
import { findNode, updateNode, type ChapterNode } from '../data/demo';
import { createArchiveClient } from '../db/chapterArchive';
import { readBookBytes } from '../db/library';
import { writeFileProject, type FileCard, type FileProjectInfo } from '../db/projectFile';
import { openMemoryDb } from '../db/wasmDb';
import { CATEGORY_TIMELINE } from '../domain/cardCategories';
import { deletedRecordsFor, moveNodesTo, placesOf, withoutNodes } from '../domain/chapterMulti';
import {
  archiveDeletion,
  emptyArchive,
  versionsForNode,
  type BookArchive,
  type DeletedRecord,
} from '../domain/chapterVersions';
import { loadProjects } from '../domain/outline';
import { nodesAfterStructureUndo } from '../domain/structureUndo';
import {
  createState,
  getProjectCards,
  persistProjectNow,
  reduce,
  restoreDeletedChaptersWithArchive,
  type Action,
  type SampleState,
} from './sampleStore';

const BOOK = 'p-wo162';

function makeTree(): ChapterNode[] {
  const chapter = (id: string, children?: ChapterNode[]): ChapterNode => ({
    id,
    type: 'file',
    title: `【範例】${id}`,
    progress: 'Draft',
    content: `【範例】${id} 的正文。`,
    ...(children ? { children } : {}),
  });
  const scene = (id: string): ChapterNode => ({ id, type: 'scene', title: `【範例】${id}`, content: `【範例】${id}` });
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '【範例】第一卷',
      expanded: true,
      children: [chapter('c1', [scene('s1'), scene('s2')]), chapter('c2'), chapter('c3')],
    },
    chapter('f1'),
    {
      id: 'v2',
      type: 'folder',
      title: '【範例】第二卷',
      expanded: true,
      children: [chapter('c4', [scene('s3')])],
    },
  ];
}

function makeCards(): FileCard[] {
  return ['c2', 'c3', 'c4'].map((chapterId, index) => ({
    id: `evt-${chapterId}`,
    parent_id: null,
    category: CATEGORY_TIMELINE,
    title: `【範例】事件 ${chapterId}`,
    content: '【範例】事件內容',
    color: '#61AFEF',
    is_collapsed: 0,
    sort_order: index,
    storyTime: '第一年',
    timelineOrder: index,
    chapterId,
  }));
}

function shape(nodes: readonly ChapterNode[]): string {
  return nodes.map((node) => (node.children?.length ? `${node.id}(${shape(node.children)})` : node.id)).join(' ');
}

const ORIGINAL = 'v1(c1(s1 s2) c2 c3) f1 v2(c4(s3))';

function memoryArchive() {
  const store = new Map<string, BookArchive>();
  return createArchiveClient({
    async read(bookId) {
      return store.get(bookId) ?? emptyArchive();
    },
    async write(bookId, archive) {
      store.set(bookId, archive);
    },
  });
}

function setup() {
  const holder: { state: SampleState; actions: Action[] } = {
    state: createState(new Date('2026-12-10T10:00:00+08:00')),
    actions: [],
  };
  const dispatch = (action: Action) => {
    holder.actions.push(action);
    holder.state = reduce(holder.state, action);
  };
  dispatch({ type: 'add-project', id: BOOK, title: '【範例】多選', shape: 'novel', startedMs: 0 });
  dispatch({ type: 'focus-project', id: BOOK });
  dispatch({ type: 'set-nodes', projectId: BOOK, nodes: makeTree() });
  dispatch({ type: 'set-cards', projectId: BOOK, cards: makeCards() });
  const nodes = () => holder.state.projects.find((project) => project.id === BOOK)!.nodes;
  const links = () => getProjectCards(holder.state, BOOK).map((card) => `${card.id}:${card.chapterId ?? '-'}`);
  const rev = () => holder.state.contentRevById?.[BOOK] ?? 0;
  return { holder, dispatch, nodes, links, rev };
}

/** 和寫作頁整批刪除同一套步驟。 */
async function deleteBatch(book: ReturnType<typeof setup>, ids: string[]) {
  const archive = memoryArchive();
  const before = book.nodes();
  const records = deletedRecordsFor(before, ids, 1000, getProjectCards(book.holder.state, BOOK));
  await archive.update(
    BOOK,
    (current) =>
      records.reduceRight(
        (acc: BookArchive, record: DeletedRecord) => archiveDeletion(acc, record, versionsForNode(record.node, 1000)),
        current,
      ),
    'delete',
  );
  book.dispatch({ type: 'set-nodes', projectId: BOOK, nodes: withoutNodes(before, ids)! });
  return { archive, records };
}

describe('WO-162 整批刪除與還原', () => {
  it('刪章：紀錄各一筆；還原回原順序、時間線全部連回、只送一次 set-nodes、紀錄一起拿掉', async () => {
    const book = setup();
    const linksBefore = book.links();
    const revBefore = book.rev();
    const { archive, records } = await deleteBatch(book, ['c4', 'c2', 'c3']);
    expect(shape(book.nodes())).toBe('v1(c1(s1 s2)) f1 v2');
    expect(book.links()).toEqual(['evt-c2:-', 'evt-c3:-', 'evt-c4:-']);
    expect(book.rev()).toBeGreaterThan(revBefore);
    expect((await archive.read(BOOK)).deleted.map((record) => record.node.id)).toEqual(['c2', 'c3', 'c4']);

    const revDeleted = book.rev();
    book.holder.actions.length = 0;
    const kv = new Map<string, string>();
    const result = await restoreDeletedChaptersWithArchive({
      state: book.holder.state,
      dispatch: book.dispatch,
      projectId: BOOK,
      records,
      current: book.nodes(),
      archive,
      persistBook: (nextState) =>
        persistProjectNow({
          state: nextState,
          projectId: BOOK,
          dispatch: book.dispatch,
          onStashResult: () => undefined,
          store: { getItem: (key) => kv.get(key) ?? null, setItem: (key, value) => void kv.set(key, value) },
        }),
    });

    expect(result.persisted).toBe(true);
    expect(book.holder.actions.filter((action) => action.type === 'set-nodes')).toHaveLength(1);
    expect(shape(book.nodes())).toBe(ORIGINAL);
    expect(book.links()).toEqual(linksBefore);
    expect(book.rev()).toBeGreaterThan(revDeleted);
    expect((await archive.read(BOOK)).deleted).toEqual([]);
    const reloaded = loadProjects({ getItem: (key) => kv.get(key) ?? null, setItem: () => undefined });
    expect(shape(reloaded!.find((project) => project.id === BOOK)!.nodes)).toBe(ORIGINAL);
  });

  it('刪幕：時間線事件完全沒被動到，還原後順序一樣', async () => {
    const book = setup();
    const cardsBefore = getProjectCards(book.holder.state, BOOK);
    const { archive, records } = await deleteBatch(book, ['s3', 's1', 's2']);
    expect(getProjectCards(book.holder.state, BOOK)).toEqual(cardsBefore);
    await restoreDeletedChaptersWithArchive({
      state: book.holder.state,
      dispatch: book.dispatch,
      projectId: BOOK,
      records,
      current: book.nodes(),
      archive,
      persistBook: async () => true,
    });
    expect(shape(book.nodes())).toBe(ORIGINAL);
    expect(getProjectCards(book.holder.state, BOOK)).toEqual(cardsBefore);
  });

  it('同一卷的章全部刪掉再還原，順序不亂', async () => {
    const book = setup();
    const { archive, records } = await deleteBatch(book, ['c1', 'c2', 'c3']);
    await restoreDeletedChaptersWithArchive({
      state: book.holder.state,
      dispatch: book.dispatch,
      projectId: BOOK,
      records,
      current: book.nodes(),
      archive,
    });
    expect(shape(book.nodes())).toBe(ORIGINAL);
  });

  it('暫存沒成功時，紀錄留著不拿掉', async () => {
    const book = setup();
    const { archive, records } = await deleteBatch(book, ['c2', 'c3']);
    for (const persistBook of [
      async () => false,
      async () => {
        throw new Error('storage down');
      },
    ]) {
      const result = await restoreDeletedChaptersWithArchive({
        state: book.holder.state,
        dispatch: book.dispatch,
        projectId: BOOK,
        records,
        current: book.nodes(),
        archive,
        persistBook,
      });
      expect(result.persisted).toBe(false);
      expect((await archive.read(BOOK)).deleted).toHaveLength(2);
    }
  });

  it('還原不蓋掉刪除之後在別章打的字', async () => {
    const book = setup();
    const { archive, records } = await deleteBatch(book, ['c2', 'c3']);
    const typed = updateNode(book.nodes(), 'f1', (node) => ({ ...node, content: '【範例】刪完才打的字' }));
    await restoreDeletedChaptersWithArchive({
      state: book.holder.state,
      dispatch: book.dispatch,
      projectId: BOOK,
      records,
      current: typed,
      archive,
    });
    expect(findNode(book.nodes(), 'f1')!.content).toBe('【範例】刪完才打的字');
    expect(shape(book.nodes())).toBe(ORIGINAL);
  });
});

describe('WO-162 整批移動', () => {
  it('移動與復原都標成改過稿', () => {
    const book = setup();
    const before = book.nodes();
    const rev0 = book.rev();
    book.dispatch({
      type: 'set-nodes',
      projectId: BOOK,
      nodes: moveNodesTo(before, ['c1', 'c4'], { kind: 'last-in', parentId: null })!,
    });
    const rev1 = book.rev();
    expect(rev1).toBeGreaterThan(rev0);
    book.dispatch({
      type: 'set-nodes',
      projectId: BOOK,
      nodes: nodesAfterStructureUndo(book.nodes(), { kind: 'move-many', items: placesOf(before, ['c1', 'c4']) }),
    });
    expect(book.rev()).toBeGreaterThan(rev1);
    expect(shape(book.nodes())).toBe(ORIGINAL);
  });

  it('搬完寫成 .db 再重開，順序與搬後一致', async () => {
    const moved = moveNodesTo(makeTree(), ['c4', 'c2'], { kind: 'first-in', parentId: null })!;
    const info: FileProjectInfo = {
      title: '【範例】多選',
      logline: '',
      currentTheme: '',
      globalFontFamily: '',
      globalFontSize: 12,
      editorFontFamily: '',
      editorFontSize: 16,
      targetWordCount: 10000,
      dailyTargetWordCount: 500,
      categoryOrder: null,
      expandedCategories: null,
      categoriesMeta: '{}',
      lastOpenedNodeId: null,
      lastCursorPosition: 0,
    };
    const db = await openMemoryDb(new Uint8Array());
    let bytes: Uint8Array;
    try {
      writeFileProject(db.sql, info, moved, [], []);
      bytes = db.exportBytes();
    } finally {
      db.close();
    }
    const reopened = await readBookBytes('wo162-sample.db', bytes, 'wo162-reopened');
    expect(shape(reopened.tree)).toBe('c2 c4(s3) v1(c1(s1 s2) c3) f1 v2');
  });
});
