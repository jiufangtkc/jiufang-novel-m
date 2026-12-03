/**
 * WO-149 返工 1：俯瞰「進頁定位」與「離頁前記位置」的純邏輯（不碰 DOM、不碰 React，方便測試）。
 */
import type { OverviewPrefs } from './overviewPrefs';

/** 章卡在捲動容器裡的位置（由 DOM 量得）。 */
export interface ChapterCardRect {
  readonly id: string;
  readonly offsetTop: number;
  readonly offsetHeight: number;
}

/** 目前最上方的章：第一個 `offsetTop + offsetHeight > scrollTop + 8` 的章；都不符合回 null。 */
export function findTopChapterId(cards: readonly ChapterCardRect[], scrollTop: number): string | null {
  for (const card of cards) {
    if (card.offsetTop + card.offsetHeight > scrollTop + 8) return card.id;
  }
  return null;
}

/**
 * 離開俯瞰（點章名、幕進寫作）前要存的 anchor：當下立刻量到的最上方章優先；
 * 量不到（沒有容器、沒有章卡）才用先前記下的值。
 */
export function anchorForOpen(
  measured: readonly ChapterCardRect[] | null,
  scrollTop: number,
  remembered: string | null,
): string | null {
  if (measured === null) return remembered;
  return findTopChapterId(measured, scrollTop) ?? remembered;
}

export interface EntrySection {
  readonly id: string;
  readonly chapterIds: readonly string[];
}

export interface EntryPlan {
  /** 進頁後的偏好：anchor 一律清掉（用一次就清），被定位章所在的收合卷已展開。 */
  readonly prefs: OverviewPrefs;
  /** 要捲到的章；沒有就是 null。 */
  readonly target: string | null;
  readonly block: 'start' | 'center';
  /** 為了定位而自動展開的卷 id（捲動目標所在卷、上次寫作章所在卷，原本收合者）；沒有就是空陣列。 */
  readonly expandedSectionIds: readonly string[];
  /** 偏好有變動（anchor 被清或卷被展開）時為 true，需要存回去。 */
  readonly changed: boolean;
}

/**
 * 進頁定位：有有效 anchor 就用它（捲到最上面），否則用「上次寫到這裡」（置中）。
 * 捲動目標所在的卷與「上次寫作章」所在的卷若被俯瞰偏好收合，就把這兩卷（最多兩卷）從收合清單拿掉；
 * 其他收合的卷不動。捲動目標與 block 的優先順序不受影響。
 * anchor 對應的章已不存在就退回上次寫到這裡。只動俯瞰自己的偏好。
 */
export function planEntry(
  prefs: OverviewPrefs,
  sections: readonly EntrySection[],
  lastPlaceId: string | null,
): EntryPlan {
  const sectionOf = (chapterId: string) => sections.find((section) => section.chapterIds.includes(chapterId));
  const anchorValid = prefs.anchor !== null && sectionOf(prefs.anchor) !== undefined;
  const target = anchorValid ? prefs.anchor : lastPlaceId;
  const block: 'start' | 'center' = anchorValid ? 'start' : 'center';
  const wanted = new Set<string>();
  for (const id of [target, lastPlaceId]) {
    const owner = id ? sectionOf(id) : undefined;
    if (owner && prefs.collapsed.includes(owner.id)) wanted.add(owner.id);
  }
  const expandedSectionIds = [...wanted];
  const collapsed = expandedSectionIds.length > 0 ? prefs.collapsed.filter((id) => !wanted.has(id)) : prefs.collapsed;
  const changed = prefs.anchor !== null || expandedSectionIds.length > 0;
  return { prefs: { ...prefs, collapsed, anchor: null }, target, block, expandedSectionIds, changed };
}
