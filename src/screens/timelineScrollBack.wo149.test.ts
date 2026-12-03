import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planScroll, type ScrollPlanInput } from './timelineOpenEvent';

/**
 * WO-149 追加 1 再修：平板（medium）返回列表要捲到該事件。
 * 本機沒有 Chromium／jsdom，所以用純函式＋序列模擬＋原始碼接線檢查。
 */

const T = 'ev-late';

/** 模擬 TimelineScreen 的捲動 effect：回傳 (是否捲了, 執行後的 pending)。 */
function step(pending: string | null, input: Omit<ScrollPlanInput, 'pendingId'>) {
  const plan = planScroll({ pendingId: pending, ...input });
  return { plan, pending: plan.clearPending ? null : pending, scrolled: plan.action === 'scroll' };
}

/** 舊程式：事件一打開（selectedCardId === target）就清目標，之後才找列。 */
function oldBehaviorStep(pending: string | null, selectedCardId: string | null, rowFound: boolean) {
  if (pending === null || selectedCardId !== pending) return { pending, scrolled: false };
  return { pending: null, scrolled: rowFound };
}

describe('medium：打開 → 返回列表要捲到該事件', () => {
  it('打開時 wait 且不清目標；關閉後 scroll 並清掉；再算不重複捲', () => {
    const opened = step(T, {
      selectedCardId: T,
      listVisible: false,
      rowFound: false,
      cardExists: true,
    });
    expect(opened.plan.action).toBe('wait');
    expect(opened.pending).toBe(T);

    const closed = step(opened.pending, {
      selectedCardId: null,
      listVisible: true,
      rowFound: true,
      cardExists: true,
    });
    expect(closed.plan.action).toBe('scroll');
    expect(closed.scrolled).toBe(true);
    expect(closed.pending).toBeNull();

    const again = step(closed.pending, {
      selectedCardId: null,
      listVisible: true,
      rowFound: true,
      cardExists: true,
    });
    expect(again.scrolled).toBe(false);
  });

  it('舊寫法（打開就清）在同一序列會漏捲——證明此測試抓得到舊問題', () => {
    // 舊：打開時列表不在，找不到列，目標卻已被清掉。
    const opened = oldBehaviorStep(T, T, false);
    expect(opened.pending).toBeNull();
    const closed = oldBehaviorStep(opened.pending, null, true);
    expect(closed.scrolled).toBe(false); // 舊行為：返回後沒捲
    // 新：同樣序列必須在返回後捲到。
    const o = step(T, { selectedCardId: T, listVisible: false, rowFound: false, cardExists: true });
    const c = step(o.pending, { selectedCardId: null, listVisible: true, rowFound: true, cardExists: true });
    expect(c.scrolled).toBe(true);
  });

  it('列表可見但找不到列：保留目標，不清', () => {
    const r = step(T, { selectedCardId: null, listVisible: true, rowFound: false, cardExists: true });
    expect(r.plan.action).toBe('wait');
    expect(r.pending).toBe(T);
  });
});

describe('wide：列表一直可見', () => {
  it('打開後第一次就 scroll 並清掉', () => {
    const r = step(T, { selectedCardId: T, listVisible: true, rowFound: true, cardExists: true });
    expect(r.plan.action).toBe('scroll');
    expect(r.pending).toBeNull();
  });
});

describe('不殘留', () => {
  it('事件不存在 → clear', () => {
    const r = step(T, { selectedCardId: null, listVisible: true, rowFound: false, cardExists: false });
    expect(r.plan.action).toBe('clear');
    expect(r.pending).toBeNull();
  });
  it('詳情開著時改選別的事件 → clear', () => {
    const r = step(T, { selectedCardId: 'other', listVisible: false, rowFound: false, cardExists: true });
    expect(r.plan.action).toBe('clear');
    expect(r.pending).toBeNull();
  });
  it('沒有目標 → 什麼都不做', () => {
    const r = step(null, { selectedCardId: null, listVisible: true, rowFound: true, cardExists: true });
    expect(r.plan.action).toBe('wait');
    expect(r.scrolled).toBe(false);
  });
});

describe('原始碼接線', () => {
  const src = readFileSync(new URL('./TimelineScreen.tsx', import.meta.url), 'utf8');
  it('不再於事件一打開就清目標', () => {
    expect(src).not.toContain('scrollTargetRef');
    expect(src).not.toMatch(/selectedCardId !== target\)\s*return;\s*scrollTargetRef/);
  });
  it('使用 planScroll 與 pendingScrollId state', () => {
    expect(src).toContain('planScroll({');
    expect(src).toContain('useState<string | null>(null)');
    expect(src).toContain('setPendingScrollId(resolution.openId)');
  });
  it('列表可見判斷與 render 分支一致', () => {
    expect(src).toContain("listVisibleRef.current = currentCard === null || layoutMode === 'wide';");
    expect(src).toContain("if (currentCard && layoutMode !== 'wide') {");
  });
  it('捲動 hooks 在 if (!project) 提早 return 之前', () => {
    const early = src.indexOf('if (!project) {');
    expect(src.indexOf('planScroll({')).toBeGreaterThan(-1);
    expect(src.indexOf('planScroll({')).toBeLessThan(early);
    expect(src.indexOf('const [pendingScrollId')).toBeLessThan(early);
  });
});
