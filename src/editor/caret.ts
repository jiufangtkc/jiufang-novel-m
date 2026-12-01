import { measureCaret } from './caretLayout';

export { measureCaret };

/** 算出要再捲多少，游標那一行才會落在可視範圍裡，不被鍵盤或邊緣擋住。 */
export function scrollDeltaToReveal(
  caretTop: number,
  caretHeight: number,
  scrollTop: number,
  visibleHeight: number,
  padding = 24,
): number {
  const caretBottom = caretTop + caretHeight;
  const viewTop = scrollTop + padding;
  const viewBottom = scrollTop + visibleHeight - padding;
  if (caretBottom > viewBottom) return caretBottom - viewBottom;
  if (caretTop < viewTop) return caretTop - viewTop;
  return 0;
}

/**
 * WO-147 H1\uff1a\u6392\u7a0b\u5f0f\u6372\u5230\u6e38\u6a19\u3002
 * - \u540c\u4e00\u500b\u756b\u9762\u66f4\u65b0\uff08requestAnimationFrame\uff09\u6700\u591a\u91cf\u4e00\u6b21\u3002
 * - 'input'\uff08\u6253\u5b57\u3001\u9078\u5b57\u5b8c\u6210\uff09\uff1a\u96fb\u8166\uff08\u7cbe\u7d30\u6307\u6a19\uff09\u4ea4\u7d66\u700f\u89bd\u5668\u81ea\u5df1\u6372\uff0c\u4e0d\u91cf\uff1b\u624b\u6a5f\u53ea\u6709\u6b63\u6587\u805a\u7126\u4e14\u9375\u76e4\u958b\u8457\u624d\u91cf\u3002
 * - 'viewport'\uff08visualViewport \u7e2e\u653e\u3001\u6372\u52d5\uff09\uff1a\u689d\u4ef6\u540c input\uff0c\u4f46\u53ea\u5728\u9375\u76e4\u958b\u8457\u6642\u91cf\u3002
 * - 'select'\uff08\u653e\u958b\u6309\u9375\u3001\u9ede\u64ca\uff09\uff1a\u53ea\u6709\u9078\u53d6\u7bc4\u570d\u6216\u5b57\u6578\u771f\u7684\u8b8a\u4e86\u624d\u91cf\uff0c\u518d\u52a0\u4e0a input \u7684\u689d\u4ef6\u3002
 * - 'force'\uff08\u8cbc\u4e0a\u3001\u63d2\u5165\u7b26\u865f\u3001\u6574\u7ae0\u63db\u5b57\u7b49\u7a0b\u5f0f\u6539\u5b57\uff09\uff1a\u700f\u89bd\u5668\u4e0d\u6703\u81ea\u5df1\u6372\uff0c\u4e00\u5f8b\u91cf\u3002
 */
export type RevealReason = 'input' | 'viewport' | 'select' | 'force';

export function keyboardMayCoverCaret(textarea: HTMLTextAreaElement): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(pointer: fine)').matches) return false;
  if (document.activeElement !== textarea) return false;
  const root = document.documentElement;
  if (root.classList.contains('keyboard-open') || root.classList.contains('landscape-writing')) return true;
  const visual = window.visualViewport;
  return Boolean(visual && window.innerHeight - visual.height > 80);
}

export function createRevealScheduler(textarea: HTMLTextAreaElement, canReveal: () => boolean = () => true) {
  let frame = 0;
  let force = false;
  let lastSelection = '';
  const selectionKey = () => `${textarea.selectionStart}:${textarea.selectionEnd}:${textarea.value.length}`;
  const run = () => {
    frame = 0;
    const mustReveal = force;
    force = false;
    if (!canReveal()) return;
    if (!mustReveal && !keyboardMayCoverCaret(textarea)) return;
    lastSelection = selectionKey();
    revealCaret(textarea, { deferLarge: true });
  };
  return {
    request(reason: RevealReason) {
      if (reason === 'select' && selectionKey() === lastSelection) return;
      if (reason === 'force') force = true;
      else if (!keyboardMayCoverCaret(textarea)) return;
      if (frame) return;
      frame = requestAnimationFrame(run);
    },
    cancel() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      force = false;
    },
  };
}

export function revealCaret(textarea: HTMLTextAreaElement, options?: { deferLarge?: boolean }): void {
  const measured = measureCaret(textarea, options);
  if (!measured) return;
  const delta = scrollDeltaToReveal(
    measured.top,
    measured.height,
    textarea.scrollTop,
    textarea.clientHeight,
  );
  if (delta !== 0) textarea.scrollTop += delta;
}

/**
 * WO-88：看卡片的下方面板蓋住正文底部多少像素。
 * 只有「面板頂端落在正文中間、與正文左右有重疊」才算遮擋；
 * 側邊抽屜（中等、橫拿）、寬版右欄的面板頂端不低於正文頂端或左右不重疊，一律回 0，不套用直拿扣高。
 */
export function panelCoverFromBottom(
  text: { top: number; bottom: number; left: number; right: number },
  panel: { top: number; bottom: number; left: number; right: number },
): number {
  const overlapX = Math.min(text.right, panel.right) - Math.max(text.left, panel.left);
  if (overlapX <= 0) return 0;
  if (panel.top <= text.top) return 0;
  const covered = text.bottom - panel.top;
  if (covered <= 0) return 0;
  return Math.min(covered, text.bottom - text.top);
}

export const PANEL_ROOM_ATTR = 'data-card-panel-room';

/** 關閉看卡片時，恢復開啟時為了捲得到游標行而暫時加大的底部留白。 */
export function restorePanelRoom(textarea: HTMLTextAreaElement | null): void {
  if (!textarea || !textarea.hasAttribute(PANEL_ROOM_ATTR)) return;
  textarea.style.paddingBottom = textarea.getAttribute(PANEL_ROOM_ATTR) ?? '';
  textarea.removeAttribute(PANEL_ROOM_ATTR);
}

/**
 * WO-88：面板拉起後，讓游標整行留在面板上方的可見區。
 * 已可見就不捲；文末捲不到時只暫時加大這一張正文的底部留白（關閉時由 restorePanelRoom 恢復）。
 */
export function revealCaretAbovePanel(textarea: HTMLTextAreaElement, panel: HTMLElement): number {
  const measured = measureCaret(textarea);
  if (!measured) return 0;
  const covered = panelCoverFromBottom(
    textarea.getBoundingClientRect(),
    panel.getBoundingClientRect(),
  );
  if (covered <= 0) return 0;
  const visible = Math.max(0, textarea.clientHeight - covered);
  const delta = scrollDeltaToReveal(
    measured.top,
    measured.height,
    textarea.scrollTop,
    visible,
  );
  if (delta <= 0) return 0;
  const room = textarea.scrollHeight - textarea.clientHeight - textarea.scrollTop;
  if (delta > room) {
    if (!textarea.hasAttribute(PANEL_ROOM_ATTR)) {
      textarea.setAttribute(PANEL_ROOM_ATTR, textarea.style.paddingBottom);
    }
    const current = Number.parseFloat(getComputedStyle(textarea).paddingBottom) || 0;
    textarea.style.paddingBottom = `${current + (delta - room)}px`;
  }
  textarea.scrollTop += delta;
  return delta;
}
