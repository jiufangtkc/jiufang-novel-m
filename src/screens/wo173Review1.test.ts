import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * WO-173 第 1 輪審查返工：原始碼接線守衛（行為本身由 editorUndoHistory.review1.test.ts 與
 * wo173.browser.test.ts 驗證；這裡確認接線沒被改掉）。
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const editor = read('./EditorPane.tsx');
const surface = read('../editor/useWritingSurface.ts');
const termBar = read('../components/TermAutocompleteBar.tsx');
const css = read('./editorUndo.css');

describe('WO-173 返工 必修 1：刪稿暫存操作後 undo 紀錄重置', () => {
  it('手動移入刪稿暫存成功後重置', () => {
    const start = editor.indexOf('const result = actions.addTrashItem(projectId, item, { immediate: true }');
    expect(start).toBeGreaterThan(-1);
    const block = editor.slice(start, start + 400);
    expect(block).toMatch(/result\.kind === 'added'[\s\S]*resetHistory\(\)/);
  });

  it('從刪稿暫存放回本章後重置，而且在刪除暫存項目之後', () => {
    const start = editor.indexOf('const handlePutBackFromTrash');
    const end = editor.indexOf('const targetNode = project ?', start);
    expect(start).toBeGreaterThan(-1);
    const block = editor.slice(start, end);
    expect(block.indexOf('actions.removeTrashItem')).toBeGreaterThan(-1);
    expect(block.indexOf('resetHistory()')).toBeGreaterThan(block.indexOf('actions.removeTrashItem'));
  });

  it('redo 不抑制刪稿自動收集；只有 undo 抑制', () => {
    const start = surface.indexOf("if (direction === 'undo') {");
    expect(start).toBeGreaterThan(-1);
    const block = surface.slice(start, start + 200);
    expect(block).toContain('trashCapture.noteHistoryUndo()');
    expect(block).toContain('trashCapture.suppressNextCapture()');
  });
});

describe('WO-173 返工 必修 2：undo／redo 保留不計今日字數', () => {
  it('replaceText 的 countForToday:false 會記進紀錄，undo／redo 走不計入的寫入', () => {
    expect(surface).toContain("recordHistory('break', options?.countForToday === false)");
    const start = surface.indexOf('historyStepRef.current = (direction)');
    expect(start).toBeGreaterThan(-1);
    const block = surface.slice(start, start + 2200);
    expect(block).toContain('history.peekUncounted(direction)');
    expect(block).toContain('flushUncounted()');
  });
});

describe('WO-173 返工 必修 3：名詞補全獨立一步', () => {
  it('補全前先通知正文標成獨立一步，EditorPane 接上', () => {
    const complete = termBar.indexOf('onBeforeComplete?.()');
    expect(complete).toBeGreaterThan(-1);
    expect(complete).toBeLessThan(termBar.indexOf('applyTermCompletion('));
    expect(editor).toContain('onBeforeComplete={markHistoryBreak}');
  });
});

describe('WO-173 返工 必修 4：成對符號最終游標', () => {
  it('符號插入全部完成後才把游標寫進紀錄', () => {
    const start = surface.indexOf('const result = insertSymbolInto(symbolId');
    expect(start).toBeGreaterThan(-1);
    const block = surface.slice(start, start + 1800);
    expect(block).toContain('history.setSelection(');
    expect(block.indexOf('history.setSelection(')).toBeGreaterThan(block.indexOf('onCaretMoved'));
  });
});

describe('WO-173 返工 必修 5：手機橫拿鍵盤開著的 undo 鈕', () => {
  it('浮動鈕只在 landscape-writing 顯示，至少 44×44，專注模式隱藏', () => {
    expect(editor).toContain('data-testid="editor-undo-floating-btn"');
    expect(css).toMatch(/\.editor-undo-floating \{\s*display: none;/);
    expect(css).toMatch(
      /html\.landscape-writing\[data-layout="phone-landscape"\] \.editor-undo-floating \{[\s\S]*?width: 44px;[\s\S]*?height: 44px;/,
    );
    expect(css).toMatch(/html\[data-focus-mode="true"\] \.editor-undo-floating/);
  });

  it('EditorPane 的程式碼與註解不出現中文「復原」（文字走 copy 常數），避開硬編碼文案守衛', () => {
    expect(editor).not.toContain('復原');
  });
});
