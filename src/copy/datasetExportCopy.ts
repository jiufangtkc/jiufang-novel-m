/**
 * WO-153 資料集匯出用字（九方 2026-12-04 14:16 核准白話工單的「畫面用字草案」；決-1～決-3 照建議）。
 * 全部集中在這裡，由 datasetExportCopy.wo153.test.ts 鎖死。
 * 全選、取消全選、確定、取消、匯出、儲存檔案、處理中、裝置無法匯出、檔案已備妥，沿用 userFacing.ts 的 EXPORT_* 既有用字，不在這裡重寫。
 */
import { NEW_BOOK_DEFAULT_TITLE } from './userFacing';

/** 檔案頁按鈕與說明。 */
export const DATASET_EXPORT_BUTTON = '匯出資料集';
export const DATASET_EXPORT_HINT = '把角色、世界觀等卡片匯出成一個 Word 檔';

/** 選單標題與範圍選項。 */
export const DATASET_EXPORT_TITLE = '匯出資料集';
export const DATASET_SCOPE_ALL = '整份資料集';
export const DATASET_SCOPE_SELECTED = '自選分類';
/** 自選清單標題；選單裡打開清單的那一列也用同一句。 */
export const DATASET_PICKER_TITLE = '選擇分類';

/** 還沒有任何資料卡（所有可見分類的活卡都是 0）。 */
export const DATASET_NO_CARDS = '這份稿子還沒有資料卡，先新增一張再匯出。';
/** 自選卻一個分類都沒勾。 */
export const DATASET_EMPTY_SELECTION = '請先選要匯出的分類。';
/**
 * 新增（工單第 7 節表格沒有）：勾了分類，但勾的分類裡一張卡都沒有。
 * 不能借用「請先選要匯出的分類。」，因為使用者其實已經選了。
 */
export const DATASET_SELECTED_NO_CARDS = '選的分類裡還沒有資料卡，換個分類試試。';

/** 新增：自選分類的摘要，例如「已選 3 個分類」。 */
export function datasetSelectionSummary(count: number): string {
  return count === 0 ? DATASET_EMPTY_SELECTION : `已選 ${count} 個分類`;
}

/** 分類清單每一列：分類名稱加活卡張數，例如「角色（5）」。 */
export function datasetCategoryLabel(name: string, count: number): string {
  return `${name}（${count}）`;
}

/** Word 裡的字。 */
export const DATASET_DOC_SUBTITLE = '資料集';
export const DATASET_UNTITLED_CARD = '（沒有標題的卡片）';
export const DATASET_UNTITLED_BOOK = NEW_BOOK_DEFAULT_TITLE;
export function datasetStoryTimeLine(storyTime: string): string {
  return `故事時間：${storyTime}`;
}
export function datasetChapterLine(chapterTitle: string): string {
  return `出現在哪一章：${chapterTitle}`;
}
export function datasetStoryOrderLine(n: number): string {
  return `故事裡第 ${n} 件`;
}
/** 工作項目前綴（純文字，不是可勾的表單控制項）。 */
export const DATASET_TASK_OPEN = '☐';
export const DATASET_TASK_DONE = '☑';

/** 匯出日期：用裝置本地日，例如「2026年12月4日」。 */
export function datasetExportDate(now: Date): string {
  return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
}

/** 檔名裡的範圍標籤。 */
export const DATASET_FILENAME_LABEL = '資料集';
export const DATASET_FILENAME_SELECTED = '自選分類';
