/**
 * WO-148：左側目錄區塊目前停在「目錄」「大綱」還是「搜尋」。
 * 記在 sessionStorage，從正文返回或換分頁（例如去檔案頁）再回來都不會掉回錯誤的分頁。
 * 舊版只記 tree／outline，新版多了 search；舊值照樣讀得懂。
 */
export type LeftTab = 'tree' | 'outline' | 'search';

export function treeTabKey(projectId: string): string {
  return `jiufang-novel-m.tree-tab.v1:${projectId}`;
}

export function loadTreeTab(store: Pick<Storage, 'getItem'> | null | undefined, projectId: string): LeftTab {
  try {
    const value = store?.getItem(treeTabKey(projectId));
    return value === 'outline' || value === 'search' ? value : 'tree';
  } catch {
    return 'tree';
  }
}

export function saveTreeTab(
  store: Pick<Storage, 'setItem'> | null | undefined,
  projectId: string,
  tab: LeftTab,
): void {
  try {
    store?.setItem(treeTabKey(projectId), tab);
  } catch {
    // 儲存空間不能用時，只是少了記憶，不影響使用。
  }
}

/** 沒有 window（伺服端轉成文字、測試）或讀取被擋時回 null。 */
export function sessionStoreOrNull(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * 目錄區塊現在看不看得到（依既有版面規則）：
 * 手機直拿：沒選章時目錄是整頁，選章後被正文取代；
 * 手機橫拿、中等：沒選章時是整頁，選章後是抽屜（左側面板打開才看得到）；
 * 寬版：看左欄開關。
 */
export function isTreeVisible(mode: string, hasChapter: boolean, leftPanelOpen: boolean): boolean {
  if (mode === 'phone-portrait') return !hasChapter;
  if (hasChapter || mode === 'wide') return leftPanelOpen;
  return true;
}

/** 大綱元件要不要掛載：目錄看得到、不在整理模式、沒有在搜尋、且停在大綱分頁。看不到時整個卸載，不是隱藏。 */
export function shouldMountOutline(input: {
  treeVisible: boolean;
  organizing: boolean;
  searchInLeft: boolean;
  tab: LeftTab;
}): boolean {
  return input.treeVisible && !input.organizing && !input.searchInLeft && input.tab === 'outline';
}

/**
 * 浮出在正文上的目錄，選好章要收起來——但只有「真的換章」才收（章代號由一個值變成另一個值，或從沒選章變成選了章）。
 * 重新掛載（例如從檔案頁回寫作）時前後章相同，不收，才不會把剛還原的搜尋分頁關掉。
 */
export function shouldCloseOverlayOnChapterChange(
  previousChapterId: string | undefined,
  chapterId: string | undefined,
  overlayLeft: boolean,
): boolean {
  return Boolean(chapterId) && previousChapterId !== chapterId && overlayLeft;
}

/**
 * 目錄區塊裡的搜尋從「顯示中」變成「不顯示」（點結果進正文、換成目錄／大綱分頁、目錄被收起）時，
 * 記住的「搜尋」改回「目錄」；從來沒顯示過（重新掛載、還原前）不動記憶。
 */
export function tabAfterSearchLeft(tab: LeftTab, wasInLeft: boolean, nowInLeft: boolean): LeftTab {
  return wasInLeft && !nowInLeft && tab === 'search' ? 'tree' : tab;
}
