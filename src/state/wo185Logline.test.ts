import { applyDailyWriteWorks } from '../db/dailyWriteApply';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  currentShareGeneration,
  peekPreparedShare,
  rememberPreparedShare,
} from '../db/preparedShare';
import { InlineBookTitle, RenameBookDialog } from '../screens/bookTitleUi';
import { describe, expect, it } from 'vitest';
import { readBookBytes } from '../db/library';
import { openDesktopSampleMemoryDb } from '../db/testing/desktopSampleDb';
import { openMemoryDb } from '../db/wasmDb';
import {
  addProjectAction,
  attachActionForBook,
  bookLogline,
  buildPromotedFileExtras,
  createState,
  manuscriptBytesOn,
  reduce,
  SampleProvider,
  useSample,
  type SampleActions,
  type SampleState,
} from './sampleStore';

async function sample(value: string | null | undefined) {
  const db = await openDesktopSampleMemoryDb();
  try {
    if (value === undefined) db.sql.run('ALTER TABLE project_info DROP COLUMN logline');
    else db.sql.run('UPDATE project_info SET logline = ?', [value]);
    return db.exportBytes();
  } finally {
    db.close();
  }
}

async function open(bytes: Uint8Array, id = 'file-example') {
  const book = await readBookBytes('【範例】送信.db', bytes, id);
  return reduce(createState(new Date()), attachActionForBook(book, { updatedLabel: '剛剛' }));
}

function edit(state: SampleState, id: string, logline?: string, title?: string) {
  const book = state.projects.find((item) => item.id === id)!;
  return reduce(state, {
    type: 'rename-book',
    projectId: id,
    title: title ?? book.title,
    titleSavePending: book.titleSavePending ?? null,
    logline,
  });
}

describe('WO-185 一句話故事', () => {
  it('日日寫追加章節時沿用這本書的一句話故事', async () => {
    const book = await readBookBytes('【範例】來信.db', await sample('郵差送信。'), 'file-example');
    let savedStory: string | undefined;
    const outcome = await applyDailyWriteWorks(
      [{ sourceWorkId: 'sample', localDate: '2026-11-25', title: '【範例】送信', body: '郵差出門了。' }],
      {
        loadBooks: async () => [{ ...book, dailyWrite: { kind: 'ok', revision: 1, records: [] } }],
        saveBook: async (_key, _filename, _title, info) => {
          savedStory = info.logline;
          return new Uint8Array();
        },
        nowMs: () => Date.now(),
        bookGoal: () => 100000,
      },
    );
    expect(outcome).toMatchObject({ kind: 'applied', createdBook: false, added: 1 });
    expect(savedStory).toBe('郵差送信。');
  });

  it('只改故事時清掉舊分享檔，進行中的舊檔也不能放回去', async () => {
    const bytes = await sample('舊故事');
    const state = await open(bytes);
    const id = 'file-example';
    const book = state.projects.find((item) => item.id === id)!;
    let actions: SampleActions;
    function Capture() {
      actions = useSample().actions;
      return null;
    }
    renderToStaticMarkup(createElement(SampleProvider, { initialState: state }, createElement(Capture)));
    const generation = currentShareGeneration(id);
    const prepared = { key: id, filename: book.filename!, bytes };
    expect(rememberPreparedShare(id, prepared, generation)).toBe(true);
    expect(actions!.renameBook(id, book.title, '舊故事').unchanged).toBe(true);
    expect(peekPreparedShare(id)).toBe(prepared);
    expect(actions!.renameBook(id, book.title, '新故事')).toMatchObject({
      ok: true, unchanged: false, askSaveAs: false, title: book.title,
    });
    expect(peekPreparedShare(id)).toBeNull();
    expect(rememberPreparedShare(id, prepared, generation)).toBe(false);
  });

  it('電腦原地編輯與兩種視窗都放入完整長文、字數和確定取消按鈕', () => {
    const logline = '郵差'.repeat(105);
    const fields = { title: '【範例】回信', logline, onCommit: () => {} };
    const forms = [
      createElement(InlineBookTitle, fields),
      createElement(RenameBookDialog, { ...fields, placement: 'center', canWriteBack: true }),
      createElement(RenameBookDialog, { ...fields, placement: 'sheet', canWriteBack: false }),
    ];
    for (const form of forms) {
      const html = renderToStaticMarkup(form);
      expect(html).toContain('aria-label="一句話故事"');
      expect(html).toContain(logline);
      expect(html).toContain('210／200 字');
      expect(html).toContain('取消');
      expect(html).toContain('確定');
    }
  });

  it('只改故事就標成待存，匯出後重開仍在，保留其他資料與另一本書', async () => {
    const bytes = await sample('郵差送信。');
    const first = await open(bytes);
    const other = await readBookBytes('【範例】別冊.db', await sample('小貓回家。'), 'file-other');
    const state = reduce(first, attachActionForBook(other, { updatedLabel: '剛剛' }));
    const id = 'file-example';
    const before = state.projects.find((item) => item.id === id)!;
    expect(bookLogline(state, before)).toBe('郵差送信。');
    const story = '郵差每天替已消失的城鎮送信。'.repeat(20);
    const changed = edit(state, id, story);
    const book = changed.projects.find((item) => item.id === id)!;
    expect(changed.saveMeta[id]?.dirtySinceFileSave).toBe(true);
    expect(book.filename).toBe(before.filename);
    expect(book.titleSavePending).toBe(before.titleSavePending);
    expect(changed.fileExtras[other.key]).toBe(state.fileExtras[other.key]);
    expect(bookLogline(changed, changed.projects.find((item) => item.id === other.key)!)).toBe('小貓回家。');
    const saved = await manuscriptBytesOn(changed, book, bytes);
    const reopened = await readBookBytes(book.filename!, saved, id);
    expect(reopened.info.logline).toBe(story);
    expect(reopened.title).toBe(before.title);
    expect(reopened.info.currentTheme).toBe(state.fileExtras[id].info.currentTheme);
    const cleared = edit(await open(saved), id, '', '【範例】回信');
    const next = await manuscriptBytesOn(cleared, cleared.projects.find((item) => item.id === id)!, saved);
    const final = await readBookBytes(book.filename!, next, id);
    expect(final.title).toBe('【範例】回信');
    expect(final.info.logline).toBe('');
  });

  it.each([null, '', undefined, '故事'.repeat(110)])('只改書名時保留舊值（範例 %#）', async (value) => {
    const bytes = await sample(value);
    const state = await open(bytes);
    const id = 'file-example';
    const edited = edit(state, id, undefined, '【範例】新書名');
    const project = edited.projects.find((item) => item.id === id)!;
    expect(bookLogline(edited, project)).toBe(value ?? '');
    const db = await openMemoryDb(await manuscriptBytesOn(edited, project, bytes));
    try {
      expect(db.sql.select('SELECT * FROM project_info')[0].logline).toBe(value);
    } finally {
      db.close();
    }
  });

  it('新稿同時改書名和故事，第一次存檔與升格都帶入故事', async () => {
    const id = 'p-1764000000001';
    const initial = reduce(createState(new Date()), addProjectAction(id, '【範例】信', 'novel'));
    const state = edit(initial, id, '郵差找到寄件人。', '【範例】舊信');
    const book = state.projects.find((item) => item.id === id)!;
    expect(buildPromotedFileExtras(state, book, id).info.logline).toBe('郵差找到寄件人。');
    const bytes = await manuscriptBytesOn(state, book, null);
    const result = await readBookBytes('【範例】舊信.db', bytes, id);
    expect(result.title).toBe('【範例】舊信');
    expect(result.info.logline).toBe('郵差找到寄件人。');
  });
});
