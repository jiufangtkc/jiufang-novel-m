import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { createWordCountTracker, countWords, countWordsAfterEdit, hasBodyWords, hasCountableText } from './wordCount';
import { hasBodyText } from './staleSaveReminder';
import { saveProjects, saveProjectsChanged, type KeyValueStore } from './outline';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import { readChapterIdTree, readChapterSubtrees } from '../db/projectFile';
import { hasHiddenAccessors } from '../db/bookWriteClient';
import {
  applyPendingDrafts,
  loadPendingDrafts,
  PENDING_DRAFTS_KEY,
  recoverDraftsIntoTree,
  rememberPendingDraft,
} from '../editor/pendingDrafts';
import {
  attachActionForBook,
  createState,
  persistFileBookStash,
  reduce,
  type Action,
} from '../state/sampleStore';
import {
  createFileBookAutoStashController,
  createFileBookStashCoordinator,
  FILE_STASH_LARGE_DELAY_MS,
  FILE_STASH_LARGE_MAX_WAIT_MS,
  isLargeBook,
  type SampleState,
} from '../state/sampleStore';
import type { Sql } from '../db/sql';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** 程式產生的【範例】文字：中文、英文、數字、標點、空白、換行、組字附加符號混合。 */
function sampleText(seed: number, length: number): string {
  const pieces = ['的', '你', '好', '，', '。', ' ', '\n', '　', 'OK', 'e-mail', '3.5', '1,000', '12:30', "let's", '…', '——', 'é', '​', '́', '𠀀', '(a)', ',', '2026'];
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  let out = '';
  while (out.length < length) out += pieces[Math.floor(next() * pieces.length)]!;
  return out;
}

describe('WO-147 H3：增量字數與 countWords 完全一致', () => {
  it('大量隨機改動（插入、刪除、取代，含空白邊界與英數串中間）逐一比對', () => {
    let state = 42;
    const rand = (n: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state % n;
    };
    for (let round = 0; round < 300; round += 1) {
      const before = sampleText(round + 1, 40 + rand(200));
      const start = rand(before.length + 1);
      const end = Math.min(before.length, start + rand(12));
      const insert = sampleText(round + 9999, rand(14));
      const after = before.slice(0, start) + insert + before.slice(end);
      expect(countWordsAfterEdit(before, after, countWords(before))).toBe(countWords(after));
    }
  });

  it('連續追蹤：每次只依改動加減，結果恆等於從頭數', () => {
    const tracker = createWordCountTracker();
    let text = sampleText(7, 5000);
    expect(tracker.read('a/1', text)).toBe(countWords(text));
    for (let i = 0; i < 100; i += 1) {
      const at = (i * 37) % text.length;
      text = `${text.slice(0, at)}字${i} ab,cd ${text.slice(at + 3)}`;
      expect(tracker.read('a/1', text)).toBe(countWords(text));
    }
    // 換章就整章重數一次
    const other = sampleText(8, 300);
    expect(tracker.read('a/2', other)).toBe(countWords(other));
  });

  it('十萬字章：只改一個字，重算的範圍遠小於整章', () => {
    const para = '【範例】這是一段用程式產生的測試文字，不是任何人的稿子。\n';
    const before = para.repeat(3600);
    expect(before.length).toBeGreaterThan(100_000);
    const after = `${before.slice(0, 50_000)}字${before.slice(50_000)}`;
    const total = countWords(before);
    expect(countWordsAfterEdit(before, after, total)).toBe(countWords(after));
    // 以空白（換行）為界：改動只影響它所在的那一行，不必重數整章。
    const countedLengths: number[] = [];
    const real = String.prototype.slice;
    const spy = vi.spyOn(String.prototype, 'slice').mockImplementation(function (this: string, ...args: [number?, number?]) {
      const out = real.apply(this, args);
      if (this === before || this === after) countedLengths.push(out.length);
      return out;
    });
    countWordsAfterEdit(before, after, total);
    spy.mockRestore();
    expect(Math.max(...countedLengths)).toBeLessThan(200);
  });
});

describe('WO-147 H3：hasBodyText 見到第一個字就停', () => {
  it('結果與 countWords > 0 一致', () => {
    for (const text of ['', ' \n　', '​́', ',', '，', 'a', '字', ' \n 字']) {
      expect(hasCountableText(text)).toBe(countWords(text) > 0);
    }
  });

  it('第一章已有字，後面的章完全沒被讀取', () => {
    const touched: string[] = [];
    const lazy = (id: string): ChapterNode =>
      ({
        id,
        type: 'file',
        title: id,
        get content() {
          touched.push(id);
          return '【範例】正文';
        },
      }) as unknown as ChapterNode;
    const nodes = [lazy('c1'), lazy('c2'), lazy('c3')];
    expect(hasBodyText(nodes)).toBe(true);
    expect(touched).toEqual(['c1']);
    expect(hasBodyWords({ id: 'x', type: 'file', title: 'x', content: '   ' } as ChapterNode)).toBe(false);
  });
});

describe('WO-147：存檔結構仍是第 14 版', () => {
  it('CURRENT_SCHEMA_VERSION 為 14', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
  });
});

describe('WO-147 M2：本裝置新建稿暫存只重轉有改的那一本，輸出與原本逐字相同', () => {
  function memoryStore(): KeyValueStore & { last: string | null } {
    const store = {
      last: null as string | null,
      getItem: () => store.last,
      setItem: (_key: string, value: string) => {
        store.last = value;
      },
      removeItem: () => undefined,
    };
    return store as unknown as KeyValueStore & { last: string | null };
  }

  it('寫出的內容與 saveProjects 相同，沒改的稿子不再重新轉換', () => {
    const projects = ['a', 'b', 'c'].map((id) => ({ id, title: `【範例】${id}`, nodes: [] })) as never[];
    const a = memoryStore();
    const b = memoryStore();
    saveProjects(a, projects);
    saveProjectsChanged(b, projects);
    expect(b.last).toBe(a.last);

    const edited = [projects[0]!, { ...(projects[1] as object), title: '【範例】改過' } as never, projects[2]!];
    const stringify = vi.spyOn(JSON, 'stringify');
    saveProjectsChanged(b, edited);
    const calls = stringify.mock.calls.length;
    stringify.mockRestore();
    expect(calls).toBe(1);
    const c = memoryStore();
    saveProjects(c, edited);
    expect(b.last).toBe(c.last);
  });
});

describe('WO-147 M3：日日寫對帳只讀章的代號，不讀正文', () => {
  function fakeSql(rows: Record<string, unknown>[]) {
    const statements: string[] = [];
    const sql: Sql = {
      exec: () => undefined,
      run: () => undefined,
      select(statement) {
        statements.push(statement);
        if (/SELECT id, parent_id, sort_order FROM chapters/.test(statement)) {
          return rows.map(({ id, parent_id, sort_order }) => ({ id, parent_id, sort_order }));
        }
        return rows;
      },
    };
    return { sql, statements };
  }

  const rows = [
    { id: 'v1', parent_id: null, sort_order: 1, name: '卷', node_type: 'folder', content: '' },
    { id: 'c1', parent_id: 'v1', sort_order: 2, name: '章', node_type: 'file', content: '【範例】長正文' },
    { id: 'b-dw-1-0', parent_id: null, sort_order: 3, name: '日日寫章', node_type: 'file', content: '【範例】收到的稿' },
  ];

  it('目錄查詢不含 content；樹的形狀與完整讀取相同', () => {
    const { sql, statements } = fakeSql(rows);
    const tree = readChapterIdTree(sql);
    expect(tree.map((n) => n.id)).toEqual(['v1', 'b-dw-1-0']);
    expect(tree[0]!.children.map((n) => n.id)).toEqual(['c1']);
    expect(statements).toHaveLength(1);
    expect(statements[0]).not.toMatch(/content|\*/);
  });

  it('要補回的章才讀完整內容，且只讀那幾章', () => {
    const { sql, statements } = fakeSql(rows);
    const tree = readChapterIdTree(sql);
    const restored = readChapterSubtrees(sql, tree, ['b-dw-1-0']);
    expect(restored.map((n) => n.id)).toEqual(['b-dw-1-0']);
    expect(statements.at(-1)).toMatch(/WHERE id IN/);
    expect(readChapterSubtrees(sql, tree, [])).toEqual([]);
  });

  it('對帳程式不再於一般存檔時呼叫整本讀取', () => {
    const src = read('../db/dailyWriteReconcile.ts');
    expect(src).toContain('readChapterIdTree(sql)');
    expect(src.match(/readFileProject\(sql\)/g)).toHaveLength(1); // 只剩讀不到目錄時的退路
  });
});

describe('WO-147 M1：大書暫存節奏與背景寫入', () => {
  const largeChapter = (n: number): ChapterNode =>
    ({ id: `c${n}`, type: 'file', title: `章${n}`, content: '範'.repeat(60_000) }) as ChapterNode;

  it('大書的判斷只看總字數', () => {
    expect(isLargeBook([largeChapter(1)])).toBe(false);
    expect(isLargeBook([largeChapter(1), largeChapter(2), largeChapter(3)])).toBe(true);
  });

  function setup(nodes: ChapterNode[]) {
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let nextTimer = 1;
    let now = 0;
    const persisted: string[] = [];
    const project = { id: 'p1', origin: 'file', dbKey: 'k1', nodes } as never;
    const state = {
      projects: [project],
      activeProjectId: 'p1',
      fileExtras: { k1: {} },
    } as unknown as SampleState;
    const controller = createFileBookAutoStashController({
      getLatestState: () => state,
      dispatch: () => undefined,
      onStashResult: () => undefined,
      coordinator: createFileBookStashCoordinator(),
      persist: async (input) => {
        persisted.push(input.project.id);
        return true;
      },
      setTimer: (fn, ms) => {
        const id = nextTimer++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimer: (id) => void timers.delete(id),
      now: () => now,
    });
    return {
      controller,
      state,
      timers,
      persisted,
      advance(ms: number) {
        now += ms;
      },
    };
  }

  it('小書維持原本的 250 毫秒', () => {
    const h = setup([largeChapter(1)]);
    h.controller.sync(h.state);
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([250]);
  });

  it('大書停筆後等 1.5 秒；連續打字最久 5 秒內一定會存', () => {
    const h = setup([largeChapter(1), largeChapter(2), largeChapter(3)]);
    h.controller.sync(h.state);
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([FILE_STASH_LARGE_DELAY_MS]);
    // 每秒更新一次、連續 4.5 秒：計時被一直往後延
    for (let i = 0; i < 4; i += 1) {
      h.advance(1000);
      h.controller.sync(h.state);
    }
    // 已經等了 4 秒：剩下的等待縮短，不超過 5 秒上限
    const last = [...h.timers.values()].at(-1)!;
    expect(last.ms).toBeLessThanOrEqual(FILE_STASH_LARGE_MAX_WAIT_MS - 4000);
    h.advance(1000);
    h.controller.sync(h.state);
    expect([...h.timers.values()].at(-1)!.ms).toBe(0);
  });
});

describe('WO-147 M1：背景寫入的安全退路', () => {
  it('有「不可列舉的存取器」的資料不送背景（結構化複製會丟掉它）', () => {
    const plain = [{ id: 'a', content: '【範例】' }];
    expect(hasHiddenAccessors(plain)).toBe(false);
    const tricky = { id: 'b' } as Record<string, unknown>;
    Object.defineProperty(tricky, 'content', { get: () => '', enumerable: false, configurable: true });
    expect(hasHiddenAccessors([tricky])).toBe(true);
  });

  it('library 的暫存走背景寫入、手動存檔仍在原處', () => {
    const src = read('../db/library.ts');
    expect(src).toContain('persist && !options?.inPlace ? writeBookBytesInBackground : writeBookBytes');
  });
});

describe('WO-147 必修 1 第二輪：檔案稿切章／回目錄後立刻被收回，離章副本重開讀得回來', () => {
  const KEY = 'file-1764000000001';
  const NOW = Date.parse('2026-12-01T08:00:00+08:00');

  function memoryStore() {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
  }

  /** 【範例】檔案稿：兩章。 */
  function fileBookState() {
    let state = createState(new Date(NOW));
    state = reduce(
      state,
      attachActionForBook(
        {
          key: KEY,
          filename: '【範例】檔案稿.db',
          title: '【範例】檔案稿',
          info: {
            title: '【範例】檔案稿',
            logline: '',
            currentTheme: '',
            globalFontFamily: '',
            globalFontSize: 12,
            editorFontFamily: '',
            editorFontSize: 16,
            targetWordCount: 100000,
            dailyTargetWordCount: 1000,
            categoryOrder: null,
            expandedCategories: null,
            categoriesMeta: '{}',
            lastOpenedNodeId: 'chA',
            lastCursorPosition: 0,
          },
          tree: [
            { id: 'chA', type: 'file', title: 'A', progress: 'Draft', content: '【範例】A舊' },
            { id: 'chB', type: 'file', title: 'B', progress: 'Draft', content: '【範例】B舊' },
          ],
          cards: [],
          logs: [],
          wordCount: 8,
          schedule: state.schedule,
          bytes: new Uint8Array(),
          hasExternalFile: true,
          titleInFile: '【範例】檔案稿',
          titleSavePending: null,
          transfer: { kind: 'absent' },
          timeline: { kind: 'absent' },
        },
        { updatedLabel: '剛剛' },
      ),
    );
    return state;
  }

  const oldTree = (): ChapterNode[] => [
    { id: 'chA', type: 'file', title: 'A', content: '【範例】A舊' } as ChapterNode,
    { id: 'chB', type: 'file', title: 'B', content: '【範例】B舊' } as ChapterNode,
  ];
  const contentOf = (nodes: ChapterNode[], id: string) => nodes.find((n) => n.id === id)?.content;

  it('1. A 章打字後回目錄，整本還沒寫完就被收回；重開讀得回 A 章最新文字', () => {
    const store = memoryStore();
    rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】A最新' });
    // 「重開」：整本檔案仍是舊的，只靠副本
    const restored = applyPendingDrafts(oldTree(), loadPendingDrafts(store), KEY);
    expect(contentOf(restored, 'chA')).toBe('【範例】A最新');
    expect(contentOf(restored, 'chB')).toBe('【範例】B舊');
  });

  it('2. 切到 B 章打字後離頁：A、B 兩章都讀得回來，互不覆蓋', () => {
    const store = memoryStore();
    rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】A最新' });
    rememberPendingDraft(store, { projectId: KEY, chapterId: 'chB', text: '【範例】B最新' });
    rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】A更新' }); // 同章只留最新
    const drafts = loadPendingDrafts(store);
    expect(drafts).toHaveLength(2);
    const restored = applyPendingDrafts(oldTree(), drafts, KEY);
    expect(contentOf(restored, 'chA')).toBe('【範例】A更新');
    expect(contentOf(restored, 'chB')).toBe('【範例】B最新');
    // 別本稿子的副本不會套到這本
    expect(applyPendingDrafts(oldTree(), drafts, 'other-book').map((n) => n.content)).toEqual(['【範例】A舊', '【範例】B舊']);
  });

  it('3. 整本寫入成功後副本被清掉；寫入失敗則保留；寫入開始之後才留下的副本不被誤清', async () => {
    const store = memoryStore();
    vi.stubGlobal('localStorage', store);
    try {
      // 離開 A 章時文字已 commit 進狀態；寫進去的章節樹必須真的含這份文字，副本才可以清。
      const state = reduce(fileBookState(), {
        type: 'commit-text',
        projectId: KEY,
        nodeId: 'chA',
        text: '【範例】A最新',
      });
      const project = state.projects.find((p) => p.id === KEY)!;
      let writtenTree: ChapterNode[] = [];
      const extra = state.fileExtras[KEY]!;
      const dispatch = (_action: Action) => undefined;
      const onStashResult = () => undefined;

      // 失敗：保留
      rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】A最新' });
      const failed = await persistFileBookStash({
        state,
        project,
        extra,
        dispatch,
        onStashResult,
        saveBytes: async () => {
          throw new Error('寫入失敗');
        },
      });
      expect(failed).toBe(false);
      expect(loadPendingDrafts(store)).toHaveLength(1);

      // 成功：清掉；但寫入進行中才留下的 B 章副本要保留
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const inFlight = persistFileBookStash({
        state,
        project,
        extra,
        dispatch,
        onStashResult,
        saveBytes: (async (_key: string, _file: string, _title: string, _info: unknown, tree: ChapterNode[]) => {
          writtenTree = tree;
          await gate;
          return new Uint8Array([1]);
        }) as never,
      });
      // 還沒寫完就被收回：副本仍在（重開讀得回來）
      expect(loadPendingDrafts(store)).toHaveLength(1);
      rememberPendingDraft(store, { projectId: KEY, chapterId: 'chB', text: '【範例】B最新' });
      finish();
      await expect(inFlight).resolves.toBe(true);
      // 實際寫進去的章節正文，確實就是被清掉的那份副本的文字
      expect(contentOf(writtenTree, 'chA')).toBe('【範例】A最新');
      const left = loadPendingDrafts(store);
      expect(left.map((d) => d.chapterId)).toEqual(['chB']);
      expect(store.getItem(PENDING_DRAFTS_KEY)).toContain('B最新');

      // 之後再一次成功寫入（開始時已含 B 副本）才清掉 B
      const second = await persistFileBookStash({
        state,
        project,
        extra,
        dispatch,
        onStashResult,
        saveBytes: async () => new Uint8Array([2]),
      });
      expect(second).toBe(true);
      expect(loadPendingDrafts(store)).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('4. 回目錄（沒有正文框）後離頁、重開仍讀得回；上次開啟留下的副本被任何一次成功寫入清掉', () => {
    const store = memoryStore();
    // 回目錄時 A 章副本已留下；離頁處理沒有 live 草稿，不會清掉它
    rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】A最新' });
    expect(loadPendingDrafts(store)).toHaveLength(1);
    const restored = applyPendingDrafts(oldTree(), loadPendingDrafts(store), KEY);
    expect(contentOf(restored, 'chA')).toBe('【範例】A最新');
  });

  it('5. 兩份草稿誰新誰舊：較新的離章副本不被較舊的正文框草稿蓋掉；反過來用正文框草稿', () => {
    const store = memoryStore();
    const T = 1_000_000;
    // A 章：切到別的 App（T）留下正文框草稿；回來補一句、回目錄（T+5000）留下離章副本
    rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】A補了一句', at: T + 5000 });
    const olderLive = { projectId: KEY, chapterId: 'chA', text: '【範例】A舊字', at: T };
    const a = recoverDraftsIntoTree(oldTree(), loadPendingDrafts(store), olderLive, KEY);
    expect(contentOf(a.tree, 'chA')).toBe('【範例】A補了一句');
    expect(a.livePicked).toBe(false);
    expect(a.liveObsolete).toBe(true);

    // 反過來：正文框草稿較新
    const newerLive = { projectId: KEY, chapterId: 'chA', text: '【範例】A又改了', at: T + 9000 };
    const b = recoverDraftsIntoTree(oldTree(), loadPendingDrafts(store), newerLive, KEY);
    expect(contentOf(b.tree, 'chA')).toBe('【範例】A又改了');
    expect(b.livePicked).toBe(true);

    // 不同章不互相比較：B 章的正文框草稿照用，A 章仍用離章副本
    const liveB = { projectId: KEY, chapterId: 'chB', text: '【範例】B字', at: T };
    const c = recoverDraftsIntoTree(oldTree(), loadPendingDrafts(store), liveB, KEY);
    expect(contentOf(c.tree, 'chA')).toBe('【範例】A補了一句');
    expect(contentOf(c.tree, 'chB')).toBe('【範例】B字');
  });

  it('6. 停在首頁再重開：第一次重開救回的字併進離章副本，不打開那本直接再重開仍讀得回最新字', () => {
    const store = memoryStore();
    const T = 2_000_000;
    // 較舊的離章副本＋較新的正文框草稿（關掉前最後一句只在正文框草稿裡）
    rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: '【範例】A舊副本', at: T });
    const live = { projectId: KEY, chapterId: 'chA', text: '【範例】A最新一句', at: T + 3000 };

    // 第一次重開：救回，並比照 sampleStore 把救回的字併進離章副本（之後才清正文框草稿）
    const first = recoverDraftsIntoTree(oldTree(), loadPendingDrafts(store), live, KEY);
    expect(contentOf(first.tree, 'chA')).toBe('【範例】A最新一句');
    expect(first.livePicked).toBe(true);
    rememberPendingDraft(store, { projectId: KEY, chapterId: 'chA', text: live.text, at: live.at });

    // 使用者沒打開這本、沒有任何整本寫入，就再重開一次（正文框草稿已清掉）
    const second = recoverDraftsIntoTree(oldTree(), loadPendingDrafts(store), null, KEY);
    expect(contentOf(second.tree, 'chA')).toBe('【範例】A最新一句');
  });

  it('原始碼：離章時先留副本再送出整本；重開先套副本再套正文框草稿；成功後才清', () => {
    const store = read('../state/sampleStore.tsx');
    expect(store.indexOf('rememberPendingDraft(localStorage, leaving)')).toBeLessThan(
      store.indexOf('fileAutoStashController.flushNow()'),
    );
    expect(store).toContain('recoverDraftsIntoTree(book.tree, pendingDrafts, draft, book.key)');
    expect(store.indexOf('recoverDraftsIntoTree(')).toBeLessThan(store.indexOf('at: draft.at'));
    // 救回的字併進離章副本後，才清正文框草稿
    expect(store.indexOf('at: draft.at')).toBeLessThan(store.indexOf('clearLiveDraft(localStorage)'));
    expect(store.match(/clearCoveredDrafts\(localStorage, project\.id,/g)!.length).toBeGreaterThanOrEqual(2);
    const surface = read('../editor/useWritingSurface.ts');
    expect(surface).toContain('{ projectId: bookId, chapterId, text: textarea.value }');
  });
});

describe('WO-147 必修：切章、回目錄、離開頁面當場暫存，不等計時', () => {
  const chapterText = (n: number): ChapterNode =>
    ({ id: `c${n}`, type: 'file', title: `章${n}`, content: `【範例】第${n}章` }) as ChapterNode;

  function setup(nodes: ChapterNode[]) {
    const timers = new Map<number, () => void>();
    let nextTimer = 1;
    const persisted: Array<{ inPlace: boolean | undefined; generation: number | undefined }> = [];
    const project = { id: 'p1', origin: 'file', dbKey: 'k1', nodes } as never;
    const state = { projects: [project], activeProjectId: 'p1', fileExtras: { k1: {} } } as unknown as SampleState;
    const controller = createFileBookAutoStashController({
      getLatestState: () => state,
      dispatch: () => undefined,
      onStashResult: () => undefined,
      coordinator: createFileBookStashCoordinator(),
      persist: async (input) => {
        persisted.push({ inPlace: input.inPlace, generation: input.generation });
        return true;
      },
      setTimer: (fn) => {
        const id = nextTimer++;
        timers.set(id, fn);
        return id;
      },
      clearTimer: (id) => void timers.delete(id),
    });
    return { controller, state, timers, persisted };
  }

  it('檔案稿：計時還在等時切章，flushNow 立刻送出並取消計時', () => {
    const h = setup([chapterText(1)]);
    h.controller.sync(h.state);
    expect(h.timers.size).toBe(1);
    expect(h.persisted).toHaveLength(0);
    h.controller.flushNow();
    expect(h.persisted).toHaveLength(1);
    expect(h.timers.size).toBe(0);
  });

  it('檔案稿：同一份內容已送出就不重複寫；離開頁面可要求在原處寫', () => {
    const h = setup([chapterText(1)]);
    h.controller.sync(h.state);
    h.controller.flushNow();
    h.controller.flushNow();
    expect(h.persisted).toHaveLength(1);
    const g = setup([chapterText(1)]);
    g.controller.sync(g.state);
    g.controller.flushNow({ inPlace: true });
    expect(g.persisted[0]!.inPlace).toBe(true);
  });

  it('檔案稿：計時器還沒排上（狀態剛變）時 flushNow 也會送出最新內容', () => {
    const h = setup([chapterText(1)]);
    h.controller.flushNow();
    expect(h.persisted).toHaveLength(1);
  });

  it('寫作框卸載（切章／回目錄）時會要求當場暫存', async () => {
    const { setStashFlusher, requestStashFlushNow } = await import('../state/stashFlush');
    const calls: string[] = [];
    setStashFlusher(() => calls.push('flush'));
    requestStashFlushNow();
    setStashFlusher(null);
    requestStashFlushNow();
    expect(calls).toEqual(['flush']);
    const surface = read('../editor/useWritingSurface.ts');
    expect(surface.indexOf('flush(true);')).toBeLessThan(surface.indexOf('requestStashFlushNow('));
  });

  it('原始碼：離開頁面沒有正文框時也同步寫本機稿，且快照在原處寫', () => {
    const store = read('../state/sampleStore.tsx');
    expect(store).toContain('if (!live && typeof localStorage');
    expect(store).toContain('inPlace: true,');
    expect(store).toContain('fileAutoStashController.flushNow()');
    expect(store).toContain('persistLocalAutoStash({\n          store: localStorage,\n          projects: latest.projects,');
    // 打字當中的延遲仍保留
    expect(store).toContain('LOCAL_STASH_DEBOUNCE_MS = 800');
    expect(store).toContain('FILE_STASH_LARGE_DELAY_MS = 1500');
    expect(store).toContain('FILE_STASH_LARGE_MAX_WAIT_MS = 5000');
  });
});

describe('WO-147 原始碼層檢查（H2／H3／M4／搜尋）', () => {
  const editor = read('../screens/EditorPane.tsx');
  const half = read('../screens/HalfWidthReminder.tsx');
  const search = read('../components/BookSearchPanelState.ts');
  const surface = read('../editor/useWritingSurface.ts');
  const keyboard = read('../editor/useWritingKeyboard.ts');

  it('H3：寫作頁重畫時不從頭數整章、不每次把整章塞回寫作框', () => {
    expect(editor).not.toContain("countWords(chapter.content ?? '')");
    expect(editor).toContain('createWordCountTracker');
    expect(editor).toContain('defaultValue={openingText}');
    expect(editor).not.toContain("defaultValue={chapter.content ?? ''}");
  });

  it('H3：iPhone 可視範圍通知寬高沒變不 setChrome 新物件', () => {
    expect(keyboard).toContain('sameWritingChrome(prev, result) ? prev');
  });

  it('H1：輸入、放開按鍵、點擊、visualViewport 都走排程，不直接 revealCaret', () => {
    expect(surface).not.toContain('revealCaret(textarea)');
    expect(surface).toContain("reveal.request('input')");
    expect(surface).toContain("reveal.request('select')");
    expect(surface).toContain("reveal.request('viewport')");
  });

  it('H2：打字中不整章重畫；別的動畫 transitionend 不觸發', () => {
    const shift = half.slice(half.indexOf('onShift:'), half.indexOf('onShift:') + 700);
    expect(shift).not.toContain('paint()');
    expect(half).not.toContain("document.addEventListener('transitionend', later)");
    expect(half).toContain('event.target === textarea');
    expect(half).toContain('visibleTextWindow(textarea)');
  });

  it('M4：selectionchange 合併成約 500 毫秒', () => {
    expect(editor).toContain('WRITE_PLACE_SELECTION_MS = 500');
    expect(editor).toContain('selectionTimer');
  });

  it('搜尋：正文改動時不即時整本重搜，等停筆', () => {
    expect(search).toContain('SEARCH_SETTLE_MS');
    expect(search).toContain('searchBody(searchNodes, query, scope, chapterId)');
    expect(search).not.toContain('searchBody(nodes, query, scope, chapterId)');
  });
});
