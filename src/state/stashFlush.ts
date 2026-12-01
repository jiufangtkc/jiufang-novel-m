/**
 * WO-147：切章、回目錄時，要求資料層「當場」把剛寫的字寫進耐久暫存，不等 0.8 秒／1.5 秒的停頓計時。
 * 寫作框卸載時（useWritingSurface 清理）先把字 commit 進狀態，再呼叫 requestStashFlushNow()。
 * 帶上離開的那一章的稿子、章與最新正文，從檔案開的書會據此同步留下復原副本（見 pendingDrafts.ts）。
 * 放在獨立小檔，避免編輯器與資料層互相引用。
 */
export interface LeavingChapter {
  projectId: string;
  chapterId: string;
  text: string;
}

let flusher: ((leaving?: LeavingChapter) => void) | null = null;

export function setStashFlusher(next: ((leaving?: LeavingChapter) => void) | null): void {
  flusher = next;
}

export function requestStashFlushNow(leaving?: LeavingChapter): void {
  try {
    flusher?.(leaving);
  } catch {
    // 暫存失敗由原本的暫存結果提示處理；這裡不讓換章被中斷。
  }
}
