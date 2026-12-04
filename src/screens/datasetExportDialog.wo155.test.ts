import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { datasetCategoryOptions, datasetExportFilename } from '../domain/datasetExport';
import { datasetFixtureSource } from '../domain/testing/wo153DatasetFixture';
import type { DatasetExportOutcome, PreparedDataset } from '../state/sampleStore';
import { DatasetExportDialog } from './DatasetExportDialog';
import {
  datasetDialogReducer,
  initialDatasetDialogState,
  type DatasetDialogEvent,
  type DatasetDialogState,
} from './datasetExportDialogModel';

/**
 * WO-155：匯出資料集選單的格式列多了 Excel。沒有瀏覽器的測試環境：純函式逐步操作，並以靜態輸出核對畫面元素。
 */

const options = datasetCategoryOptions(datasetFixtureSource());
const run = (events: DatasetDialogEvent[], start: DatasetDialogState = initialDatasetDialogState(options)) =>
  events.reduce(datasetDialogReducer, start);
const prepared = { projectId: 'p-1', scope: 'all', file: new File(['x'], 'a.xlsx') } as PreparedDataset;

function renderDialog(initialState: Partial<DatasetDialogState> = {}): string {
  return renderToStaticMarkup(
    createElement(DatasetExportDialog, {
      projectId: 'p-1',
      categories: options,
      onClose: () => undefined,
      onExport: async (): Promise<DatasetExportOutcome> => ({ kind: 'cancelled' }),
      initialState,
    }),
  );
}

const checked = /\schecked(?:=|\s|\/|>)/;

describe('WO-155 匯出資料集：Excel 格式', () => {
  it('預設仍是 Word', () => {
    expect(initialDatasetDialogState(options).format).toBe('word');
  });

  it('選 Excel 後換回 Word 不清掉範圍；換格式都作廢已備妥的檔', () => {
    const picked = run([
      { type: 'scope', scope: 'selected' },
      { type: 'open-picker' },
      { type: 'select-none' },
      { type: 'toggle', id: 'world' },
      { type: 'picker-done' },
    ]);
    const xlsx = run([{ type: 'format', format: 'xlsx' }], { ...picked, prepared });
    expect(xlsx.format).toBe('xlsx');
    expect(xlsx.prepared).toBeNull();
    expect(xlsx.scope).toBe('selected');
    expect([...xlsx.selected]).toEqual(['world']);
    const back = run([{ type: 'format', format: 'word' }], { ...xlsx, prepared });
    expect(back.format).toBe('word');
    expect(back.prepared).toBeNull();
    expect(back.scope).toBe('selected');
    expect([...back.selected]).toEqual(['world']);
  });

  it('處理中不可改成 Excel（狀態不變，已備妥的檔也不被作廢）', () => {
    const busy = { ...initialDatasetDialogState(options), busy: true, prepared };
    expect(run([{ type: 'format', format: 'xlsx' }], busy)).toBe(busy);
  });

  it('畫面：格式列依序是 Word、網頁（Wiki）、Excel；預設選 Word，選 Excel 時只有 Excel 被勾', () => {
    const html = renderDialog();
    const labels = [...html.matchAll(/<span>(Word|網頁（Wiki）|Excel)<\/span>/g)].map((m) => m[1]);
    expect(labels).toEqual(['Word', '網頁（Wiki）', 'Excel']);
    const inputs = html.match(/<input\b[^>]*>/g) ?? [];
    expect(inputs.find((tag) => tag.includes('value="word"'))).toMatch(checked);
    expect(inputs.find((tag) => tag.includes('value="xlsx"'))).not.toMatch(checked);
    const xlsxInputs = renderDialog({ format: 'xlsx' }).match(/<input\b[^>]*>/g) ?? [];
    expect(xlsxInputs.find((tag) => tag.includes('value="xlsx"'))).toMatch(checked);
    expect(xlsxInputs.find((tag) => tag.includes('value="word"'))).not.toMatch(checked);
  });
});

describe('WO-155 檔名', () => {
  const now = new Date(2026, 11, 4, 19, 5);
  it('Excel 三種範圍都以 .xlsx 結尾；Word、網頁檔名不變', () => {
    expect(datasetExportFilename('霧港範例', 'all', [], now, 'xlsx')).toBe('霧港範例_資料集_20261204-1905.xlsx');
    expect(datasetExportFilename('霧港範例', 'selected', [{ name: '角色' }], now, 'xlsx')).toBe(
      '霧港範例_資料集_角色_20261204-1905.xlsx',
    );
    expect(datasetExportFilename('霧港範例', 'selected', [{ name: '角色' }, { name: '世界觀' }], now, 'xlsx')).toBe(
      '霧港範例_資料集_自選分類_20261204-1905.xlsx',
    );
    expect(datasetExportFilename('霧港範例', 'all', [], now)).toBe('霧港範例_資料集_20261204-1905.docx');
    expect(datasetExportFilename('霧港範例', 'all', [], now, 'html')).toBe('霧港範例_資料集_20261204-1905.html');
  });
});
