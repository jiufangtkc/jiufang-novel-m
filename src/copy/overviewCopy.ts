/**
 * WO-149 俯瞰模式用字（暫定，九方 2026-12-02 核准白話工單「暫定畫面用字」）。
 * 用字全部集中在這裡，由 overviewCopy.wo149.test.ts 鎖死；介面文案之後統一「事件／事件點」時只動這一檔。
 * 摘要相關的字（還沒寫摘要、寫摘要、摘要最多 60 字）沿用 outlineCopy，不複製。
 */
import { formatInteger } from '../domain/formatNumber';
import { splitChapterTitle } from '../domain/timeline';

/** 入口與頁面標題。 */
export const OVERVIEW_NAV_LABEL = '俯瞰模式';
export const OVERVIEW_TITLE = '俯瞰模式';
/** 頁首返回。 */
export const OVERVIEW_BACK = '回寫作';
/** 檢視切換。 */
export const OVERVIEW_VIEW_FULL = '章＋幕';
export const OVERVIEW_VIEW_CHAPTERS = '只看章';
export const OVERVIEW_VIEW_SWITCH_ARIA = '檢視方式';
/** 上次寫到的章。 */
export const OVERVIEW_LAST_PLACE = '上次寫到這裡';
/** 事件點區塊。 */
export const OVERVIEW_CONNECT_EVENT = '連事件點';
export const OVERVIEW_EVENT_EMPTY_TIME = '尚未填寫';
/** 卷標題列沒有摘要時的入口。 */
export const OVERVIEW_WRITE_VOLUME_SUMMARY = '寫卷的摘要';
/** 面板。 */
export const OVERVIEW_PANEL_HINT = '一個事件點只會出現在一章。選到已連在別章的，會從原本那章移過來（可以復原）。';
export const OVERVIEW_PANEL_LINKED = '已連到這章';
export const OVERVIEW_PANEL_UNLINKED = '還沒連到任何章';
export const OVERVIEW_PANEL_OTHER = '連在其他章的事件點';
export const OVERVIEW_PANEL_UNLINK = '取消連結';
export const OVERVIEW_PANEL_LINK = '連到這章';
export const OVERVIEW_PANEL_MOVE = '移到這章';
export const OVERVIEW_PANEL_ADD_IN_TIMELINE = '到時間軸新增事件';
export const OVERVIEW_PANEL_DONE = '完成';
export const OVERVIEW_PANEL_CLOSE_ARIA = '關閉事件點面板';
export const OVERVIEW_PANEL_HANDLE_ARIA = '事件點面板把手';
export const OVERVIEW_PANEL_SECTION_EMPTY = '沒有';
/** 復原提示列。 */
export const OVERVIEW_UNDO = '復原';
export const OVERVIEW_UNDO_REGION_ARIA = '連結變更提示';
export const OVERVIEW_UNDO_NOTICE_ORIGIN_GONE = '原本那一章已經不在了，這個事件點改為還沒連到任何章。';
export const OVERVIEW_UNDO_NOTICE_CHANGED = '這個事件點剛剛已在別處改過，這次沒有復原。';
export const OVERVIEW_UNDO_NOTICE_MISSING = '這個事件點已經不在了，這次沒有復原。';
export const OVERVIEW_LINK_REJECTED = '這一章已經不在了，沒有連結。';
export const OVERVIEW_LINK_EVENT_MISSING = '這個事件點已經不在了，沒有連結。';
/** 空白狀態。 */
export const OVERVIEW_NO_EVENTS = '這本書的時間軸還沒有事件。事件點建好後，會顯示在每一章的卡片上。';
export const OVERVIEW_GO_TIMELINE = '去時間軸';
export const OVERVIEW_NO_EVENTS_DISMISS = '關閉說明';
export const OVERVIEW_NO_CHAPTERS_TITLE = '這份稿子還沒有章';
export const OVERVIEW_NO_CHAPTERS_BODY = '到寫作頁的目錄新增一章，就能在這裡俯瞰全書。';
export const OVERVIEW_GO_WRITE = '去寫作';
/** 讀螢幕報讀。 */
export const OVERVIEW_REGION_ARIA = '俯瞰模式';

/** 偏好相關畫面若要說「這個裝置」，必須走 localDevicePhrase；目前畫面上沒有這類說明文字。 */

/** 事件點區塊標題：事件點 N。 */
export function overviewEventCount(count: number): string {
  return `事件點 ${formatInteger(count)}`;
}

/** 卡片上被收起來的事件點數量。 */
export function overviewMoreEvents(count: number): string {
  return `還有 ${formatInteger(count)} 個`;
}

/** 故事第幾件。 */
export function overviewStoryPosition(position: number): string {
  return `第 ${formatInteger(position)} 件`;
}

/** 卷標題列：N 章・N 字・事件點 N。 */
export function overviewVolumeStats(chapters: number, words: number, events: number): string {
  return `${formatInteger(chapters)} 章・${formatInteger(words)} 字・事件點 ${formatInteger(events)}`;
}

export function overviewWords(count: number): string {
  return `${formatInteger(count)} 字`;
}

/** 面板標題：第○章　○○的事件點（章名與副標之間是一個全形空白）。 */
export function overviewPanelTitle(chapterTitle: string): string {
  const { lead, sub } = splitChapterTitle(chapterTitle);
  return sub !== '' ? `${lead}　${sub}的事件點` : `${chapterTitle}的事件點`;
}

/** 朗讀：打開「第〇章」接著寫。 */
export function overviewOpenAria(title: string): string {
  return `打開「${title}」接著寫`;
}

/** 朗讀：編輯「第〇章」的摘要。 */
export function overviewEditSummaryAria(title: string): string {
  return `編輯「${title}」的摘要`;
}

/** 朗讀：「第〇章」的事件點。 */
export function overviewEventsAria(title: string): string {
  return `「${title}」的事件點`;
}

/** 朗讀：點事件到時間軸打開它（WO-149 追加 1；用字暫定，待九方確認）。 */
export function overviewEventOpenAria(title: string): string {
  return `在時間軸開啟事件點「${title}」`;
}

/** 朗讀：卷收合／展開。 */
export function overviewToggleAria(title: string, expanded: boolean): string {
  return expanded ? `收合${title}` : `展開${title}`;
}

/** 復原提示列的內容。 */
export function overviewLinkNotice(kind: 'link' | 'unlink' | 'move', eventTitle: string, chapterTitle: string): string {
  if (kind === 'unlink') return `已取消「${eventTitle}」的連結`;
  if (kind === 'move') return `已把「${eventTitle}」移到${chapterTitle}`;
  return `已把「${eventTitle}」連到${chapterTitle}`;
}
