import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as copy from './fileUpdateCopy';

const SIMPLIFIED = '这个们还时开关说么为见后从两乐书页应当发会来对样检问让选换变现没З';

describe('WO-177 介面字句（九方 2026-12-22 核准用字，一字不差）', () => {
  it('首頁小提示、存檔頁、四種結果', () => {
    expect(copy.FILE_UPDATE_HINT_TEXT).toBe('要看看開啟時的那個檔案有沒有更新嗎？');
    expect(copy.FILE_UPDATE_BUTTON).toBe('檢查稿件更新');
    expect(copy.FILE_UPDATE_ROW_HINT).toBe('看看開啟時的那個檔案，有沒有在別台電腦改過');
    expect(copy.FILE_UPDATE_CHECKING).toBe('正在檢查…');
    expect(copy.FILE_UPDATE_UP_TO_DATE).toBe('這份稿子已經是最新的。');
    expect(copy.FILE_UPDATE_UP_TO_DATE_LOCAL_DIRTY).toBe('開啟時的那個檔案沒有更新。這個裝置上還有還沒存回檔案的改動。');
    expect(copy.FILE_CHANGED_TITLE).toBe('開啟時的那個檔案和上次讀到的不一樣');
    expect(copy.FILE_CHANGED_BODY).toBe('這個裝置上的稿子沒有還沒存回檔案的改動。換成檔案裡的內容前，會先把這個裝置上現在的內容留一份。');
    expect([copy.FILE_CHANGED_REPLACE, copy.FILE_CHANGED_CANCEL]).toEqual(['換成檔案裡的內容', '先不要']);
    expect(copy.FILE_UPDATE_REPLACED).toBe('已換成開啟時那個檔案裡的內容。');
    expect(copy.BOTH_CHANGED_TITLE).toBe('兩邊都有改過');
    expect(copy.BOTH_CHANGED_BODY).toBe('開啟時的那個檔案在別處更新了，這個裝置上的稿子也有還沒存回檔案的改動。要留哪一份？');
    expect([copy.BOTH_KEEP_LOCAL, copy.BOTH_SAVE_AS_THEN_REPLACE, copy.BOTH_REPLACE, copy.BOTH_CANCEL]).toEqual([
      '保留這個裝置上的稿子',
      '先另存這個裝置上的稿子，再換成檔案裡的內容',
      '換成檔案裡的內容（換掉這個裝置上的改動）',
      '取消',
    ]);
    expect(copy.DISCARD_CONFIRM_TITLE).toBe('要換成檔案裡的內容嗎？');
    expect(copy.DISCARD_CONFIRM_BODY).toBe('這個裝置上還沒存回檔案的改動會被換掉。換之前會先留一份，但之後不一定找得回來。');
    expect([copy.DISCARD_CONFIRM_REPLACE, copy.DISCARD_CONFIRM_CANCEL]).toEqual(['換成檔案裡的內容', '取消']);
    expect(copy.FILE_UPDATE_NOT_FOUND).toBe('找不到開啟時的那個檔案。它可能被搬走、改名或刪掉了。這個裝置上的稿子沒有動。');
    expect(copy.FILE_UPDATE_PERMISSION_DENIED).toBe('沒有讀取那個檔案的權限，這次沒有檢查。這個裝置上的稿子沒有動。');
    expect(copy.FILE_UPDATE_NOT_REMEMBERED_ASK).toBe('這份稿子還沒記住開啟時的那個檔案。要現在選一次那個檔案來比對嗎？');
    expect([copy.FILE_UPDATE_PICK, copy.FILE_UPDATE_PICK_CANCEL]).toEqual(['選檔案比對', '取消']);
    expect(copy.FILE_UPDATE_UNSAVED_NEW).toBe('這份稿子還沒存成檔案，沒有可以比對的原檔。');
  });

  it('全部字句與新增的改版說明都沒有簡體字', () => {
    const texts = (Object.values(copy) as unknown[]).filter((value): value is string => typeof value === 'string');
    const notes = readFileSync('src/data/whatsNew.ts', 'utf8');
    for (const text of [...texts, notes]) {
      for (const char of SIMPLIFIED) expect(text.includes(char), `${char} 是簡體字`).toBe(false);
    }
  });

  it('元件不硬寫這些字，一律引用常數', () => {
    for (const file of ['src/screens/FileUpdateHost.tsx', 'src/screens/FilesScreen.tsx', 'src/screens/HomeScreen.tsx']) {
      // 去掉註解再看：只檢查會顯示給使用者的字面值。
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(text).not.toContain('檢查稿件更新');
    }
  });
});
