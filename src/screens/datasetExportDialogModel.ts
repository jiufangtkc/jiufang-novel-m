import {
  countDatasetCards,
  pruneDatasetSelection,
  type DatasetCategoryOption,
  type DatasetFormat,
  type DatasetScope,
} from '../domain/datasetExport';
import type { PreparedDataset } from '../state/sampleStore';

/**
 * WO-153：匯出資料集選單的畫面狀態。純函式，方便在沒有瀏覽器的測試裡逐步操作。
 * 與正文匯出的 exportDialogModel 分開：選取集合是分類代碼，不是章節代號。
 * WO-154 起有格式選擇（Word／網頁），預設 Word；範圍規則兩種格式共用。
 *
 * - 預設整份；切到自選分類時預設全選（分類通常只有幾個，從全部再取消比較快）。
 * - 自選清單裡的修改先放在 draft，按「確定」才套用；按「取消」捨棄這次修改、保留進入前的選取。
 * - 至少勾一個分類才能確定。
 */
export interface DatasetDialogState {
  /** WO-154：匯出格式，預設 Word。 */
  format: DatasetFormat;
  scope: DatasetScope;
  /** 已確定的自選分類（分類代碼）。 */
  selected: ReadonlySet<string>;
  view: 'menu' | 'picker';
  /** 自選清單開著時正在改的那一份。 */
  draft: ReadonlySet<string>;
  busy: boolean;
  message: 'no-cards' | 'empty-selection' | 'selected-no-cards' | 'device-fail' | null;
  /** 手勢失效時已備妥、等使用者再點「儲存檔案」的檔案。 */
  prepared: PreparedDataset | null;
}

export type DatasetDialogEvent =
  | { type: 'format'; format: DatasetFormat }
  | { type: 'scope'; scope: DatasetScope }
  | { type: 'open-picker' }
  | { type: 'toggle'; id: string }
  | { type: 'select-all'; options: readonly DatasetCategoryOption[] }
  | { type: 'select-none' }
  | { type: 'picker-done' }
  | { type: 'picker-cancel' }
  | { type: 'start' }
  | { type: 'finish'; outcome: 'delivered' | 'cancelled' | 'failed' | 'empty' | 'busy' | 'needs-gesture'; prepared?: PreparedDataset }
  | { type: 'sync-categories'; options: readonly DatasetCategoryOption[] };

export function initialDatasetDialogState(
  options: readonly DatasetCategoryOption[],
  overrides: Partial<DatasetDialogState> = {},
): DatasetDialogState {
  const all = new Set(options.map((item) => item.id));
  return {
    format: 'word',
    scope: 'all',
    selected: all,
    view: 'menu',
    draft: new Set(all),
    busy: false,
    message: null,
    prepared: null,
    ...overrides,
  };
}

export function datasetDialogReducer(state: DatasetDialogState, event: DatasetDialogEvent): DatasetDialogState {
  switch (event.type) {
    case 'format':
      // 處理中不可改；換格式要作廢已備妥的檔（副檔名與內容都不同），但不動已選的範圍。
      if (state.busy) return state;
      return { ...state, format: event.format, prepared: null, message: null };
    case 'scope':
      if (state.busy) return state;
      return { ...state, scope: event.scope, prepared: null, message: null };
    case 'open-picker':
      if (state.busy) return state;
      return { ...state, view: 'picker', draft: new Set(state.selected), message: null };
    case 'toggle': {
      const draft = new Set(state.draft);
      if (draft.has(event.id)) draft.delete(event.id);
      else draft.add(event.id);
      return { ...state, draft };
    }
    case 'select-all':
      return { ...state, draft: new Set(event.options.map((item) => item.id)) };
    case 'select-none':
      return { ...state, draft: new Set() };
    case 'picker-done':
      // 沒勾任何分類時「確定」是停用的；事件仍防守檢查，不套用空選取。
      if (state.draft.size === 0) return state;
      return { ...state, view: 'menu', selected: new Set(state.draft), scope: 'selected', prepared: null };
    case 'picker-cancel':
      return { ...state, view: 'menu', draft: new Set(state.selected) };
    case 'start':
      return { ...state, busy: true, message: null };
    case 'finish':
      if (event.outcome === 'needs-gesture') return { ...state, busy: false, prepared: event.prepared ?? null };
      if (event.outcome === 'failed') return { ...state, busy: false, prepared: null, message: 'device-fail' };
      if (event.outcome === 'empty') {
        return { ...state, busy: false, prepared: null, message: state.scope === 'selected' ? 'selected-no-cards' : 'no-cards' };
      }
      // 取消：安靜回到原選單；成功：由畫面關閉選單。
      return { ...state, busy: false, prepared: null };
    case 'sync-categories': {
      const selected = pruneDatasetSelection(event.options, state.selected);
      const draft = pruneDatasetSelection(event.options, state.draft);
      // 沒有分類被刪掉就維持原狀態，不多觸發一次重畫。
      if (selected.size === state.selected.size && draft.size === state.draft.size) return state;
      return { ...state, selected, draft };
    }
  }
}

/** 目前範圍會輸出幾張卡。 */
export function datasetSelectedCardCount(state: DatasetDialogState, options: readonly DatasetCategoryOption[]): number {
  return countDatasetCards(options, state.scope, state.selected);
}

/** 「匯出」按鈕要不要停用：處理中、整份沒有卡、自選卻沒勾、或勾的分類裡沒有卡。 */
export function datasetExportDisabled(state: DatasetDialogState, options: readonly DatasetCategoryOption[]): boolean {
  if (state.busy) return true;
  if (state.scope === 'selected' && state.selected.size === 0) return true;
  return datasetSelectedCardCount(state, options) === 0;
}

/** 選單上要顯示的提示（不按也看得到的那種）。 */
export function datasetStandingMessage(
  state: DatasetDialogState,
  options: readonly DatasetCategoryOption[],
): DatasetDialogState['message'] {
  if (state.message) return state.message;
  if (countDatasetCards(options, 'all', state.selected) === 0) return 'no-cards';
  if (state.scope === 'selected' && state.selected.size === 0) return 'empty-selection';
  if (datasetSelectedCardCount(state, options) === 0) return 'selected-no-cards';
  return null;
}
