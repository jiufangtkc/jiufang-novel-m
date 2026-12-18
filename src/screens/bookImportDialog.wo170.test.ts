import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { buildPlaceGroups } from '../domain/bookImport';
import { ImportTextDialog, type BookImportView, type ImportDialogStep } from './ImportTextDialog';
import type { TextImportPreview } from '../state/sampleStore';

/**
 * WO-170：匯入視窗（書內與首頁）的畫面內容。用伺服端渲染逐步檢查字句、按鈕順序與測試代號；
 * 沙箱內開不了無頭瀏覽器時，這組仍能跑。只用【範例】假稿。
 */

const file = (id: string, title: string): ChapterNode => ({ id, type: 'file', title, content: '' });
const NODES: ChapterNode[] = [
  { id: 'v1', type: 'folder', title: '第一卷　霧港', children: [file('c1', '第一章　末班車'), file('c2', '第二章　雨夜的狐狸')] },
  { id: 'v2', type: 'folder', title: '第二卷　燈塔', children: [file('c3', '第三章　燈塔的信')] },
];
const PREVIEW: TextImportPreview = {
  chapters: [
    { title: '序章　霧裡的燈', content: 'a' },
    { title: '第一章　來信', content: 'b' },
    { title: '第二章　回信', content: 'c' },
  ],
  hits: 3,
  prefaceAdded: false,
  usedExample: false,
};

function book(over: Partial<BookImportView> = {}): BookImportView {
  return {
    stepLabel: '第 2 步，共 4 步',
    filename: '範例-燈塔來信.txt',
    blank: false,
    groups: buildPlaceGroups(NODES),
    placeId: 'end',
    onPlaceId: () => undefined,
    how: 'merge',
    onHow: () => undefined,
    bar: null,
    backLabel: '回上一步改位置',
    onBackStep: () => undefined,
    becomesNovel: false,
    mergeTail: '……月台上只剩一盞燈。',
    mergeHead: '雨停了。站務員把燈關掉。',
    onNext: () => undefined,
    ...over,
  };
}

function render(step: ImportDialogStep, extra: { book?: BookImportView; preview?: TextImportPreview | null } = {}): string {
  return renderToStaticMarkup(
    createElement(ImportTextDialog, {
      placement: 'sheet',
      step,
      example: '',
      preview: extra.preview ?? null,
      working: null,
      onExampleChange: () => undefined,
      onPreview: () => undefined,
      onBack: () => undefined,
      onConfirm: () => undefined,
      onNoSplit: () => undefined,
      onClose: () => undefined,
      book: extra.book,
    }),
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const testIds = (html: string) => [...html.matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1]);

describe('WO-170 書內匯入視窗：第 2 步插在哪裡', () => {
  const html = render('place', { book: book() });

  it('步驟小字、標題、檔名、說明', () => {
    expect(html).toContain('第 2 步，共 4 步');
    expect(html).toContain('<h2');
    expect(text(html)).toContain('插在哪裡？');
    expect(text(html)).toContain('文字檔：範例-燈塔來信.txt');
    expect(text(html)).toContain('匯入的內容會變成章，放在你選的位置。');
  });

  it('依卷分組、預設是放到全書最後面並標「✓ 預設」、清單沒有幕', () => {
    const t = text(html);
    expect(t.indexOf('全書')).toBeLessThan(t.indexOf('最上層（不放在任何卷）'));
    expect(t.indexOf('最上層（不放在任何卷）')).toBeLessThan(t.indexOf('第一卷　霧港'));
    expect(t.indexOf('第一卷　霧港')).toBeLessThan(t.indexOf('第二卷　燈塔'));
    expect(t).toContain('放到全書最後面|✓ 預設');
    expect(t).toContain('放到最上層最前面');
    expect(t).toContain('放到『第二章　雨夜的狐狸』後面');
    expect(t).toContain('放到這卷最後面');
    expect(t).not.toContain('幕');
    expect(html.match(/✓ 預設/g)).toHaveLength(1);
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="book-import-place"[^>]*data-place-id="end"/);
    expect(html.match(/role="radio"/g)).toHaveLength(9);
  });

  it('按鈕只有「下一步：填章名例子」「取消」', () => {
    expect(text(html)).toContain('下一步：填章名例子');
    expect(testIds(html).filter((id) => id.startsWith('import-text-') && !['import-text-dialog', 'import-text-step', 'import-text-file'].includes(id))).toEqual([
      'import-text-next',
      'import-text-cancel',
    ]);
  });

  it('沒有分卷的書：只有「全書」一組小標', () => {
    const flat = render('place', {
      book: book({ groups: buildPlaceGroups([file('c1', '第一章　末班車'), file('c2', '第二章　雨夜的狐狸')]) }),
    });
    expect(flat.match(/data-testid="book-import-group-title"/g)).toHaveLength(1);
    expect(text(flat)).toContain('放到最前面');
    expect(text(flat)).not.toContain('放到最上層最前面');
    expect(text(flat)).not.toContain('這卷');
  });

  it('空白書：只寫「這份稿子還沒有章。」「匯入的內容會成為這份稿子的章。」，沒有位置清單', () => {
    const blank = render('place', { book: book({ blank: true, groups: [] }) });
    expect(text(blank)).toContain('這份稿子還沒有章。|匯入的內容會成為這份稿子的章。');
    expect(blank).not.toContain('role="radio"');
    expect(text(blank)).not.toContain('文字檔裡');
    expect(text(blank)).toContain('下一步：填章名例子');
  });
});

describe('WO-170 書內匯入視窗：單篇怎麼放', () => {
  it('標題、說明、兩個選項與預設；合併時下一步是「看匯入預覽」，另放新章時是「填章名例子」', () => {
    const merge = render('how', { book: book({ stepLabel: '第 2 步，共 3 步' }) });
    expect(text(merge)).toContain('匯入的文字要怎麼放？');
    expect(text(merge)).toContain('這份稿子是單篇，只有一篇文章。');
    expect(text(merge)).toContain('合併進同一篇');
    expect(text(merge)).toContain('接在這篇最後面，這份稿子仍然是單篇。');
    expect(text(merge)).toContain('另外放成新的章');
    expect(text(merge)).toContain('放在這篇後面，成為新的章。這份稿子會變成長篇，出現目錄。');
    expect(merge).toMatch(/aria-checked="true"[^>]*data-testid="book-import-how-merge"/);
    expect(merge).toMatch(/aria-checked="false"[^>]*data-testid="book-import-how-separate"/);
    expect(merge.match(/✓ 預設/g)).toHaveLength(1);
    expect(text(merge)).toContain('下一步：看匯入預覽');
    const separate = render('how', { book: book({ how: 'separate' }) });
    expect(text(separate)).toContain('下一步：填章名例子');
    expect(separate).toMatch(/aria-checked="true"[^>]*data-testid="book-import-how-separate"/);
  });
});

describe('WO-170 書內匯入視窗：章名例子、預覽、合併預覽', () => {
  it('第 3 步：位置條在上、按鈕依序「看分章預覽」「回上一步改位置」「取消」', () => {
    const html = render('example', { book: book({ stepLabel: '第 3 步，共 4 步', bar: '會插在：全書最後面（第二卷　燈塔）' }) });
    expect(text(html)).toContain('第 3 步，共 4 步');
    expect(text(html)).toContain('匯入文字檔');
    expect(text(html).indexOf('會插在：全書最後面（第二卷　燈塔）')).toBeLessThan(text(html).indexOf('你的章名長什麼樣？'));
    expect(testIds(html).filter((id) => /^import-text-(preview-button|back-step|cancel)$/.test(id))).toEqual([
      'import-text-preview-button',
      'import-text-back-step',
      'import-text-cancel',
    ]);
    expect(text(html)).toContain('回上一步改位置');
  });

  it('第 4 步：找到章、位置條、按鈕依序確定匯入／回去改例子／不分章／取消／回上一步改位置', () => {
    const html = render('preview', {
      preview: PREVIEW,
      book: book({ stepLabel: '第 4 步，共 4 步', bar: '會插在：『第一章　末班車』後面（第一卷　霧港）' }),
    });
    expect(text(html)).toContain('找到 3 章，第一章是『序章　霧裡的燈』');
    expect(text(html)).toContain('會插在：『第一章　末班車』後面（第一卷　霧港）');
    expect(testIds(html).filter((id) => /^import-text-(confirm|back|no-split|cancel|back-step)$/.test(id))).toEqual([
      'import-text-confirm',
      'import-text-back',
      'import-text-no-split',
      'import-text-cancel',
      'import-text-back-step',
    ]);
    expect(text(html)).toContain('不分章（全部放成一章）');
    expect(html).not.toContain('book-import-becomes-novel');
  });

  it('單篇另外放成新的章：預覽有「匯入後這份稿子會變成長篇，目錄會列出每一章。」，回上一步是「改放法」', () => {
    const html = render('preview', {
      preview: PREVIEW,
      book: book({ bar: '會插在：這篇後面（另外放成新的章）', becomesNovel: true, backLabel: '回上一步改放法' }),
    });
    expect(text(html)).toContain('會插在：這篇後面（另外放成新的章）');
    expect(text(html)).toContain('匯入後這份稿子會變成長篇，目錄會列出每一章。');
    expect(text(html)).toContain('回上一步改放法');
    // 「不分章」仍可按，提醒就在同一個畫面
    expect(html).toContain('import-text-no-split');
  });

  it('空白書：位置條「會放進：這份稿子（原本還沒有章）」，回上一步只寫「回上一步」', () => {
    const html = render('preview', {
      preview: PREVIEW,
      book: book({ bar: '會放進：這份稿子（原本還沒有章）', backLabel: '回上一步', blank: true }),
    });
    expect(text(html)).toContain('會放進：這份稿子（原本還沒有章）');
    expect(text(html)).toContain('回上一步');
    expect(text(html)).not.toContain('回上一步改');
  });

  it('找不到章名：沿用既有說明，仍可確定匯入', () => {
    const html = render('preview', {
      preview: { chapters: [{ title: '第一章　', content: 'x' }], hits: 0, prefaceAdded: false, usedExample: true },
      book: book({ bar: '會插在：全書最後面' }),
    });
    expect(text(html)).toContain('找不到符合這個例子的章名');
    expect(text(html)).toContain('確定匯入後，全文會放在一章，章名是「第一章　」。');
    expect(html).toContain('import-text-confirm');
  });

  it('單篇合併預覽（第 3 步，共 3 步）：位置條、分隔線、說明、按鈕「確定匯入」「回上一步改放法」「取消」', () => {
    const html = render('merge', {
      book: book({ stepLabel: '第 3 步，共 3 步', bar: '會放在：這篇最後面（合併進同一篇）', backLabel: '回上一步改放法' }),
    });
    const t = text(html);
    expect(t).toContain('第 3 步，共 3 步');
    expect(t).toContain('會放在：這篇最後面（合併進同一篇）');
    expect(t).toContain('會接在原本這篇的最後面');
    expect(t).toContain('……月台上只剩一盞燈。');
    expect(t).toContain('—— 從這裡開始是匯入的文字 ——');
    expect(t).toContain('雨停了。站務員把燈關掉。');
    expect(t).toContain('文字檔裡如果有章名，會照原樣留在文字裡，不會另外分成好幾章。匯入後這份稿子仍然是單篇。');
    expect(t.indexOf('……月台上只剩一盞燈。')).toBeLessThan(t.indexOf('—— 從這裡開始是匯入的文字 ——'));
    expect(t.indexOf('—— 從這裡開始是匯入的文字 ——')).toBeLessThan(t.indexOf('雨停了。'));
    expect(testIds(html).filter((id) => /^import-text-(confirm|back-step|cancel|back|no-split)$/.test(id))).toEqual([
      'import-text-confirm',
      'import-text-back-step',
      'import-text-cancel',
    ]);
  });
});

describe('WO-170 首頁匯入視窗維持原樣（沒給 book）', () => {
  it('第 1 步：標題、欄位、按鈕「看分章預覽」「取消」；沒有步驟小字、位置條、回上一步', () => {
    const html = render('example');
    const t = text(html);
    expect(t).toContain('匯入文字檔');
    expect(t).toContain('你的章名長什麼樣？');
    expect(t).toContain('可以填「01章」或「Chapter 1」。留白就自動判斷。');
    expect(testIds(html)).not.toContain('import-text-step');
    expect(testIds(html)).not.toContain('book-import-bar');
    expect(testIds(html)).not.toContain('import-text-back-step');
    expect(testIds(html).filter((id) => /^import-text-(preview-button|cancel)$/.test(id))).toEqual([
      'import-text-preview-button',
      'import-text-cancel',
    ]);
  });

  it('預覽：按鈕依序確定匯入／回去改例子／不分章／取消，沒有書內才有的字句', () => {
    const html = render('preview', { preview: PREVIEW });
    expect(testIds(html).filter((id) => /^import-text-(confirm|back|no-split|cancel|back-step)$/.test(id))).toEqual([
      'import-text-confirm',
      'import-text-back',
      'import-text-no-split',
      'import-text-cancel',
    ]);
    expect(text(html)).toContain('找到 3 章，第一章是『序章　霧裡的燈』');
    expect(text(html)).not.toContain('會插在');
    expect(text(html)).not.toContain('變成長篇');
    expect(text(html)).not.toContain('第 4 步');
  });
});
