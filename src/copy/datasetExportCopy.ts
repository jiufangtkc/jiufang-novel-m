/**
 * WO-153 資料集匯出用字（九方 2026-12-04 14:16 核准白話工單的「畫面用字草案」；決-1～決-3 照建議）。
 * 全部集中在這裡，由 datasetExportCopy.wo153.test.ts 鎖死。
 * 全選、取消全選、確定、取消、匯出、儲存檔案、處理中、裝置無法匯出、檔案已備妥，沿用 userFacing.ts 的 EXPORT_* 既有用字，不在這裡重寫。
 */
import { NEW_BOOK_DEFAULT_TITLE } from './userFacing';

/** 檔案頁按鈕與說明。 */
export const DATASET_EXPORT_BUTTON = '匯出資料集';
/** WO-155：說明改成同時提到 Word、網頁與 Excel（暫定，待介面文案確認）。 */
export const DATASET_EXPORT_HINT = '可把角色、世界觀等卡片匯出成 Word、網頁，或匯出成 Excel 方便給人檢閱。';

/** WO-154：選單裡的格式選項（格式列標題沿用 userFacing 的 EXPORT_FORMAT_LEGEND）。 */
export const DATASET_FORMAT_WORD = 'Word';
export const DATASET_FORMAT_WIKI = '網頁（Wiki）';
/** WO-155：Excel（單一 .xlsx）。 */
export const DATASET_FORMAT_XLSX = 'Excel';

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

/** WO-155：Excel 裡的字（暫定，待介面文案確認）。 */
export const DATASET_XLSX_COLUMNS = {
  level: '層級',
  parent: '上層卡',
  title: '標題',
  content: '內容',
  storyTime: '故事時間',
  storyOrder: '故事順序',
  chapter: '出現章節',
  color: '顏色',
} as const;
/** 分類名稱清完是空的時，工作表用這個名字。 */
export const DATASET_XLSX_FALLBACK_SHEET = '分類';
/** 內容超過 Excel 單格上限時，接在截斷處後面。 */
export const DATASET_XLSX_TOO_LONG = '……（內容太長，後面沒有放進來）';

/**
 * WO-154：網頁（Wiki）裡的字（暫定，待介面文案確認）。
 * 帶 {n}、{q} 的是範本，由網頁裡的腳本把數字與（已跳脫的）搜尋字換進去。
 */
export const DATASET_WIKI_LABELS = {
  menu: '目錄',
  navLabel: '分類目錄',
  searchPlaceholder: '搜尋卡片',
  home: '首頁',
  timeline: '時間線',
  root: DATASET_DOC_SUBTITLE,
  children: '子卡（{n}）',
  related: '相關卡片',
  flashback: '倒敘',
  unassigned: '還沒寫進任何章',
  searchTitle: '搜尋結果',
  searchEmpty: '請輸入要找的字。',
  searchNone: '沒有找到含「{q}」的卡片。',
  searchHits: '找到 {n} 張含「{q}」的卡片。',
  notFound: '找不到這張卡片。',
  categoryCount: '{name}　{n} 張',
  statCategories: '{n} 個分類',
  statCards: '{n} 張卡片',
  statEvents: '{n} 則時間軸事件',
  timelineTeaser: '照故事裡發生的先後，把 {n} 則事件排成一條。點進去就可以逐則打開。',
  timelineLegend: '照故事裡發生的先後，由上往下排。',
  timelineFlashbackNote: '表示讀者較晚讀到、故事裡卻更早發生。',
  timelineNote: '時間軸分類裡的卡片仍可從目錄一張張打開。這條時間線只放最上層的事件，子卡不會出現在線上。',
} as const;
