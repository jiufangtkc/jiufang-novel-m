import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { datasetCategoryOptions } from '../domain/datasetExport';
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
 * WO-154：匯出資料集選單的格式列。沒有瀏覽器的測試環境：純函式逐步操作，並以靜態輸出核對畫面元素。
 */

const options = datasetCategoryOptions(datasetFixtureSource());
const run = (events: DatasetDialogEvent[], start: DatasetDialogState = initialDatasetDialogState(options)) =>
  events.reduce(datasetDialogReducer, start);
const prepared = { projectId: 'p-1', scope: 'all', file: new File(['x'], 'a.docx') } as PreparedDataset;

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

describe('WO-154 匯出資料集：格式', () => {
  it('預設 Word', () => {
    expect(initialDatasetDialogState(options).format).toBe('word');
  });

  it('切換格式不清掉已選的範圍，並作廢已備妥的檔', () => {
    const picked = run([
      { type: 'scope', scope: 'selected' },
      { type: 'open-picker' },
      { type: 'select-none' },
      { type: 'toggle', id: 'character' },
      { type: 'picker-done' },
    ]);
    expect([...picked.selected]).toEqual(['character']);
    const ready = { ...picked, prepared };
    const next = run([{ type: 'format', format: 'wiki' }], ready);
    expect(next.format).toBe('wiki');
    expect(next.scope).toBe('selected');
    expect([...next.selected]).toEqual(['character']);
    expect(next.prepared).toBeNull();
    // 換回去也一樣作廢
    expect(run([{ type: 'format', format: 'word' }], { ...next, prepared }).prepared).toBeNull();
  });

  it('處理中不可改格式（狀態不變，已備妥的檔也不被作廢）', () => {
    const busy = { ...initialDatasetDialogState(options), busy: true, prepared };
    expect(run([{ type: 'format', format: 'wiki' }], busy)).toBe(busy);
  });

  it('格式不影響「匯出」能不能按：範圍規則兩種格式共用', () => {
    const wiki = run([{ type: 'format', format: 'wiki' }, { type: 'scope', scope: 'selected' }]);
    expect(wiki.format).toBe('wiki');
    expect(wiki.scope).toBe('selected');
  });

  it('畫面：格式列有「Word」與「網頁（Wiki）」，預設選 Word', () => {
    const html = renderDialog();
    expect(html).toContain('>Word</span>');
    expect(html).toContain('>網頁（Wiki）</span>');
    const inputs = html.match(/<input\b[^>]*>/g) ?? [];
    expect(inputs.find((tag) => tag.includes('value="word"'))).toMatch(/\schecked(?:=|\s|\/|>)/);
    expect(inputs.find((tag) => tag.includes('value="wiki"'))).not.toMatch(/\schecked(?:=|\s|\/|>)/);
    const wiki = renderDialog({ format: 'wiki' });
    const wikiInputs = wiki.match(/<input\b[^>]*>/g) ?? [];
    expect(wikiInputs.find((tag) => tag.includes('value="wiki"'))).toMatch(/\schecked(?:=|\s|\/|>)/);
  });
});
