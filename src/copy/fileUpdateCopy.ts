/**
 * WO-177：開稿比對電腦上的原檔、「檢查稿件更新」的介面字句（九方 2026-12-22 15:27 核准的用字）。
 * 元件、動作與測試只引用這裡的常數，不硬寫字串。
 */

// 首頁：已記住原檔、但這次瀏覽器還沒允許讀取時的小提示
export const FILE_UPDATE_HINT_TEXT = '要看看開啟時的那個檔案有沒有更新嗎？';
export const FILE_UPDATE_BUTTON = '檢查稿件更新';
export const FILE_UPDATE_HINT_CLOSE_ARIA = '關閉這個提示';

// 存檔頁那一列
export const FILE_UPDATE_ROW_HINT = '看看開啟時的那個檔案，有沒有在別台電腦改過';
export const FILE_UPDATE_CHECKING = '正在檢查…';

// 情境 A：原檔沒變
export const FILE_UPDATE_UP_TO_DATE = '這份稿子已經是最新的。';
export const FILE_UPDATE_UP_TO_DATE_LOCAL_DIRTY =
  '開啟時的那個檔案沒有更新。這個裝置上還有還沒存回檔案的改動。';

// 情境 B：原檔變了、這個裝置沒有未存的改動
export const FILE_CHANGED_TITLE = '開啟時的那個檔案和上次讀到的不一樣';
export const FILE_CHANGED_BODY =
  '這個裝置上的稿子沒有還沒存回檔案的改動。換成檔案裡的內容前，會先把這個裝置上現在的內容留一份。';
export const FILE_CHANGED_REPLACE = '換成檔案裡的內容';
export const FILE_CHANGED_CANCEL = '先不要';
export const FILE_UPDATE_REPLACED = '已換成開啟時那個檔案裡的內容。';

// 情境 C：兩邊都有改動
export const BOTH_CHANGED_TITLE = '兩邊都有改過';
export const BOTH_CHANGED_BODY =
  '開啟時的那個檔案在別處更新了，這個裝置上的稿子也有還沒存回檔案的改動。要留哪一份？';
export const BOTH_KEEP_LOCAL = '保留這個裝置上的稿子';
export const BOTH_SAVE_AS_THEN_REPLACE = '先另存這個裝置上的稿子，再換成檔案裡的內容';
export const BOTH_REPLACE = '換成檔案裡的內容（換掉這個裝置上的改動）';
export const BOTH_CANCEL = '取消';

// 情境 C 選「換掉」的二次確認
export const DISCARD_CONFIRM_TITLE = '要換成檔案裡的內容嗎？';
export const DISCARD_CONFIRM_BODY =
  '這個裝置上還沒存回檔案的改動會被換掉。換之前會先留一份，但之後不一定找得回來。';
export const DISCARD_CONFIRM_REPLACE = '換成檔案裡的內容';
export const DISCARD_CONFIRM_CANCEL = '取消';

// 情境 D：讀不到、沒權限、沒記住、新建未存
export const FILE_UPDATE_NOT_FOUND =
  '找不到開啟時的那個檔案。它可能被搬走、改名或刪掉了。這個裝置上的稿子沒有動。';
export const FILE_UPDATE_PERMISSION_DENIED =
  '沒有讀取那個檔案的權限，這次沒有檢查。這個裝置上的稿子沒有動。';
export const FILE_UPDATE_NOT_REMEMBERED_ASK =
  '這份稿子還沒記住開啟時的那個檔案。要現在選一次那個檔案來比對嗎？';
export const FILE_UPDATE_PICK = '選檔案比對';
export const FILE_UPDATE_PICK_CANCEL = '取消';
export const FILE_UPDATE_UNSAVED_NEW = '這份稿子還沒存成檔案，沒有可以比對的原檔。';

// 其他失敗（讀得到但打不開、換檔失敗）：不動這個裝置上的稿子
export const FILE_UPDATE_READ_FAILED = '開啟時的那個檔案讀不出來，這次沒有檢查。這個裝置上的稿子沒有動。';
export const FILE_UPDATE_REPLACE_FAILED = '沒能換成檔案裡的內容，這個裝置上的稿子維持原樣。';
