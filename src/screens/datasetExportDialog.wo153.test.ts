import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import {
  DATASET_NO_CARDS,
  DATASET_SELECTED_NO_CARDS,
} from '../copy/datasetExportCopy';
import { EXPORT_DEVICE_FAIL, EXPORT_READY_HINT } from '../copy/userFacing';
import { datasetCategoryOptions, type DatasetCategoryOption } from '../domain/datasetExport';
import {
  DATASET_EMPTY_CATEGORY,
  DATASET_INSPIRATION,
  datasetFixtureSource,
} from '../domain/testing/wo153DatasetFixture';
import { LayoutProvider } from '../layout';
import { SampleProvider, type DatasetExportOutcome } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { DatasetExportDialog } from './DatasetExportDialog';
import {
  datasetDialogReducer,
  datasetExportDisabled,
  datasetSelectedCardCount,
  datasetStandingMessage,
  initialDatasetDialogState,
  type DatasetDialogEvent,
  type DatasetDialogState,
} from './datasetExportDialogModel';
import { FilesScreen } from './FilesScreen';

/**
 * WO-153：匯出資料集選單（決-1：獨立選單）。沒有瀏覽器的測試環境：用純函式逐步操作，
 * 並以靜態輸出核對畫面元素。這不是真機視覺驗收，四種版面的觀感由派工者在沙箱外做。
 */

const options = datasetCategoryOptions(datasetFixtureSource());
const run = (events: DatasetDialogEvent[], start: DatasetDialogState = initialDatasetDialogState(options)) =>
  events.reduce(datasetDialogReducer, start);

function renderDialog(initialState: Partial<DatasetDialogState> = {}, list: readonly DatasetCategoryOption[] = options): string {
  return renderToStaticMarkup(
    createElement(DatasetExportDialog, {
      projectId: 'p-1',
      categories: list,
      onClose: () => undefined,
      onExport: async (): Promise<DatasetExportOutcome> => ({ kind: 'cancelled' }),
      initialState,
    }),
  );
}

describe('WO-153 匯出資料集選單狀態', () => {
  it('預設整份、至少有可匯出的卡、沒有提示；切到自選分類時預設全選', () => {
    const state = initialDatasetDialogState(options);
    expect(state).toMatchObject({ scope: 'all', view: 'menu', busy: false, message: null, prepared: null });
    expect([...state.selected]).toEqual(options.map((item) => item.id));
    expect(datasetExportDisabled(state, options)).toBe(false);
    expect(datasetStandingMessage(state, options)).toBeNull();
    const selected = run([{ type: 'scope', scope: 'selected' }]);
    expect(selected.scope).toBe('selected');
    expect(selected.selected.size).toBe(options.length);
    expect(datasetExportDisabled(selected, options)).toBe(false);
    // 進入清單時預設全選
    const picker = run([{ type: 'open-picker' }], selected);
    expect(picker.view).toBe('picker');
    expect(picker.draft.size).toBe(options.length);
  });

  it('取消全選後不能確定；事件也防守不套用空選取；至少勾一個才能確定', () => {
    const picker = run([{ type: 'scope', scope: 'selected' }, { type: 'open-picker' }, { type: 'select-none' }]);
    expect(picker.draft.size).toBe(0);
    expect(run([{ type: 'picker-done' }], picker)).toBe(picker);
    const one = run([{ type: 'toggle', id: 'character' }, { type: 'picker-done' }], picker);
    expect(one.view).toBe('menu');
    expect(one.scope).toBe('selected');
    expect([...one.selected]).toEqual(['character']);
    // 按鈕的 disabled 也對得上
    const html = renderDialog({ view: 'picker', scope: 'selected', draft: new Set() });
    expect(html).toMatch(/<button[^>]*data-testid="dataset-picker-done"[^>]*disabled/);
    const enabled = renderDialog({ view: 'picker', scope: 'selected', draft: new Set(['character']) });
    expect(enabled).not.toMatch(/<button[^>]*data-testid="dataset-picker-done"[^>]*disabled/);
  });

  it('取消清單：捨棄這次修改、保留進入前的選取，不匯出', () => {
    const base = run([{ type: 'scope', scope: 'selected' }, { type: 'open-picker' }, { type: 'select-none' }, { type: 'toggle', id: 'world' }, { type: 'picker-done' }]);
    expect([...base.selected]).toEqual(['world']);
    const edited = run([{ type: 'open-picker' }, { type: 'select-all', options }, { type: 'picker-cancel' }], base);
    expect(edited.view).toBe('menu');
    expect([...edited.selected]).toEqual(['world']);
    expect([...edited.draft]).toEqual(['world']);
    expect(edited.busy).toBe(false);
    expect(edited.prepared).toBeNull();
  });

  it('選了自選卻一個都沒勾：匯出停用，顯示「請先選要匯出的分類。」', () => {
    const state = initialDatasetDialogState(options, { scope: 'selected', selected: new Set() });
    expect(datasetExportDisabled(state, options)).toBe(true);
    expect(datasetStandingMessage(state, options)).toBe('empty-selection');
    const html = renderDialog({ scope: 'selected', selected: new Set() });
    expect(html).toContain('請先選要匯出的分類。');
    expect(html).toMatch(/<button[^>]*data-testid="dataset-confirm"[^>]*disabled/);
  });

  it('整份資料集一張卡都沒有：匯出停用並提示「這份稿子還沒有資料卡，先新增一張再匯出。」', () => {
    const empty = datasetCategoryOptions({ cards: [], categoryOrder: null, categoriesMeta: '{}' });
    const state = initialDatasetDialogState(empty);
    expect(datasetExportDisabled(state, empty)).toBe(true);
    expect(datasetStandingMessage(state, empty)).toBe('no-cards');
    const html = renderDialog({}, empty);
    expect(html).toContain(DATASET_NO_CARDS);
    expect(DATASET_NO_CARDS).toBe('這份稿子還沒有資料卡，先新增一張再匯出。');
    expect(html).toMatch(/<button[^>]*data-testid="dataset-confirm"[^>]*disabled/);
  });

  it('勾的分類裡一張卡都沒有：也不交付空檔，給另一句說明', () => {
    const state = initialDatasetDialogState(options, { scope: 'selected', selected: new Set([DATASET_EMPTY_CATEGORY]) });
    expect(datasetSelectedCardCount(state, options)).toBe(0);
    expect(datasetExportDisabled(state, options)).toBe(true);
    expect(datasetStandingMessage(state, options)).toBe('selected-no-cards');
    expect(renderDialog({ scope: 'selected', selected: new Set([DATASET_EMPTY_CATEGORY]) })).toContain(DATASET_SELECTED_NO_CARDS);
  });

  it('處理中鎖住：不能改範圍、不能開清單，匯出鈕停用；失敗顯示既有的「這個裝置目前無法匯出，請稍後再試。」；取消安靜回原選單', () => {
    const busy = run([{ type: 'start' }]);
    expect(busy.busy).toBe(true);
    expect(run([{ type: 'scope', scope: 'selected' }], busy)).toBe(busy);
    expect(run([{ type: 'open-picker' }], busy)).toBe(busy);
    expect(datasetExportDisabled(busy, options)).toBe(true);
    expect(renderDialog({ busy: true })).toContain('正在準備檔案，請稍候。');
    const failed = run([{ type: 'finish', outcome: 'failed' }], busy);
    expect(failed).toMatchObject({ busy: false, message: 'device-fail' });
    expect(renderDialog({ message: 'device-fail' })).toContain(EXPORT_DEVICE_FAIL);
    expect(run([{ type: 'finish', outcome: 'cancelled' }], busy)).toMatchObject({ busy: false, message: null, prepared: null });
    // 結果是「空」時依範圍給提示
    expect(run([{ type: 'finish', outcome: 'empty' }], busy).message).toBe('no-cards');
    expect(run([{ type: 'finish', outcome: 'empty' }], { ...busy, scope: 'selected' }).message).toBe('selected-no-cards');
  });

  it('手勢失效：顯示「檔案已備妥，請按「儲存檔案」。」與「儲存檔案」鈕，用既有字句', () => {
    const prepared = { projectId: 'p-1', scope: 'all' as const, file: new File([new Uint8Array([1])], 'x.docx') };
    const state = run([{ type: 'start' }, { type: 'finish', outcome: 'needs-gesture', prepared }]);
    expect(state.prepared).toBe(prepared);
    const html = renderDialog({ prepared });
    expect(html).toContain(EXPORT_READY_HINT);
    expect(html).toContain('data-testid="dataset-save-file"');
    expect(html).not.toContain('data-testid="dataset-confirm"');
    // 改範圍就作廢已備妥的檔
    expect(run([{ type: 'scope', scope: 'selected' }], state).prepared).toBeNull();
  });

  it('清單開著時分類被刪掉：已選與草稿都拿掉不存在的代號；沒有變動就維持同一個狀態物件', () => {
    const state = run([{ type: 'scope', scope: 'selected' }, { type: 'open-picker' }]);
    const fewer = options.filter((item) => item.id !== 'world');
    const next = run([{ type: 'sync-categories', options: fewer }], state);
    expect(next.selected.has('world')).toBe(false);
    expect(next.draft.has('world')).toBe(false);
    expect(next.selected.size).toBe(options.length - 1);
    expect(run([{ type: 'sync-categories', options: fewer }], next)).toBe(next);
  });
});

describe('WO-153 匯出資料集畫面', () => {
  it('選單：標題「匯出資料集」，範圍只有「整份資料集／自選分類」，預設整份；沒有 TXT 格式選項（WO-154 起格式列只有 Word／網頁）', () => {
    const html = renderDialog();
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toMatch(/<h2 id="dataset-dialog-title"[^>]*>匯出資料集<\/h2>/);
    expect(html).toContain('整份資料集');
    expect(html).toContain('自選分類');
    const inputs = html.match(/<input\b[^>]*>/g) ?? [];
    const allInput = inputs.find((tag) => tag.includes('value="all"'));
    const selectedInput = inputs.find((tag) => tag.includes('value="selected"'));
    expect(allInput).toMatch(/\schecked(?:=|\s|\/|>)/);
    expect(selectedInput).not.toMatch(/\schecked(?:=|\s|\/|>)/);
    expect(html).not.toContain('TXT');
    expect(html).not.toContain('Word（.docx）');
    expect(html).toContain('data-testid="dataset-dialog-actions"');
    // 整份時不顯示「選擇分類」那一列
    expect(html).not.toContain('data-testid="dataset-open-picker"');
    const selected = renderDialog({ scope: 'selected' });
    expect(selected).toContain('data-testid="dataset-open-picker"');
    expect(selected).toContain('已選 6 個分類');
  });

  it('自選清單：只列可見分類（含「靈感」與沒有卡的分類）、依資料集順序、每列帶張數；沒有 AI 對話紀錄', () => {
    const html = renderDialog({ view: 'picker', scope: 'selected', draft: new Set(options.map((item) => item.id)) });
    expect(html).toContain('data-testid="dataset-picker"');
    expect(html).toMatch(/<h2 id="dataset-dialog-title"[^>]*>選擇分類<\/h2>/);
    const labels = [...html.matchAll(/data-testid="dataset-check-([^"]+)"[^>]*aria-label="([^"]+)"/g)].map((m) => [m[1], m[2]]);
    expect(labels).toEqual([
      ['summary', '本書綱要（1）'],
      ['character', '角色（5）'],
      ['world', '世界觀（1）'],
      ['timeline', '時間軸（2）'],
      [DATASET_INSPIRATION, '靈感（1）'],
      [DATASET_EMPTY_CATEGORY, '空分類（0）'],
    ]);
    expect(html).not.toContain('AI 對話紀錄');
    expect(html).not.toContain('ai_chat');
    expect(html).toContain('全選');
    expect(html).toContain('取消全選');
    expect(html).toContain('已選 6 個分類');
    expect(html).toMatch(/role="checkbox"[^>]*aria-checked="true"/);
    const some = renderDialog({ view: 'picker', scope: 'selected', draft: new Set(['character']) });
    expect(some).toContain('已選 1 個分類');
    expect(some).toMatch(/data-testid="dataset-row-world"[^>]*data-check="unchecked"/);
    expect(some).toMatch(/data-testid="dataset-row-character"[^>]*data-check="checked"/);
  });

  it('Escape 在清單裡只回到選單、在選單裡只關閉；兩條路都不呼叫匯出', () => {
    const source = readFileSync(new URL('./DatasetExportDialog.tsx', import.meta.url), 'utf8');
    const handler = source.slice(source.indexOf('const onKeyDown'), source.indexOf('return (', source.indexOf('const onKeyDown')));
    expect(handler).toContain("event.key !== 'Escape'");
    expect(handler).toContain("send({ type: 'picker-cancel' })");
    expect(handler).toContain('close()');
    expect(handler).not.toContain('runExport');
    expect(handler).not.toContain('onExport');
  });

  it('樣式沿用匯出選單：可捲動內容加底部固定操作列（同一份 importExport.css）', () => {
    const source = readFileSync(new URL('./DatasetExportDialog.tsx', import.meta.url), 'utf8');
    expect(source).toContain("import './importExport.css'");
    expect(source).toContain('export-dialog-body');
    expect(source).toContain('export-dialog-actions');
  });
});

describe('WO-153 檔案頁入口（決-1：獨立選單，不塞進「匯出稿子」）', () => {
  function renderFiles(): string {
    return renderToStaticMarkup(
      createElement(
        SampleProvider,
        { initialState: demoFixtureState(new Date(), { withDemoStats: true }) },
        createElement(
          LayoutProvider,
          { initialMode: 'phone-portrait' },
          createElement(
            MemoryRouter,
            { initialEntries: ['/p/fog/files'] },
            createElement(Routes, null, createElement(Route, { path: '/p/:projectId/files', element: createElement(FilesScreen) })),
          ),
        ),
      ),
    );
  }

  it('「匯出全文」下面多一列「匯出資料集」與說明；選單要按了才出現；原來的「匯出全文」說明沒變', () => {
    const html = renderFiles();
    const full = html.indexOf('data-testid="export-full-text"');
    const dataset = html.indexOf('data-testid="export-dataset"');
    expect(full).toBeGreaterThan(-1);
    expect(dataset).toBeGreaterThan(full);
    expect(html).toContain('匯出資料集');
    expect(html).toContain('可把角色、世界觀等卡片匯出成 Word、網頁，或匯出成 Excel 方便給人檢閱。');
    expect(html).toContain('把全文或自選章節匯出成一個 Word 或 TXT 檔');
    const tag = html.match(/<button[^>]*data-testid="export-dataset"[^>]*>/)?.[0] ?? '';
    expect(tag).toContain('aria-haspopup="dialog"');
    expect(tag).toContain('class="setting-row"');
    expect(tag).not.toContain('aria-disabled');
    expect(html).not.toContain('data-testid="dataset-dialog"');
    expect(html).not.toContain('data-testid="export-dialog"');
  });

  it('既有「匯出稿子」選單沒有被塞進資料集選項（原始碼沒有任何 dataset 字樣）', () => {
    for (const file of ['./ExportDialog.tsx', './exportDialogModel.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source.toLowerCase()).not.toContain('dataset');
      expect(source).not.toContain('資料集');
    }
    const copy = readFileSync(new URL('../copy/userFacing.ts', import.meta.url), 'utf8');
    expect(copy).toContain("export const EXPORT_DIALOG_TITLE = '匯出稿子';");
  });

  it('入口有自己的狀態與焦點回位', () => {
    const source = readFileSync(new URL('./FilesScreen.tsx', import.meta.url), 'utf8');
    expect(source).toContain('datasetOpen');
    expect(source).toContain('datasetButtonRef.current?.focus()');
    expect(source).toContain('actions.exportDataset(request, options)');
    // 正文匯出仍走原本的動作
    expect(source).toContain('actions.exportFullText(request, options)');
  });
});
