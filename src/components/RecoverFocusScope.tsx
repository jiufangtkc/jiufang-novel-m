import { useEffect, useRef, type ReactNode } from 'react';

/**
 * WO-167：資料集「找回」浮層的鍵盤焦點範圍。
 * 資料集的最近刪除清單原本是整頁／整欄取代，後面沒有可按的按鈕；改成浮層後，
 * 要讓焦點進到浮層、Tab 只在浮層內轉圈、關掉後回到原本的入口。
 * 外觀不變（display: contents），不攔截其他事件。
 */
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement | null): HTMLElement[] {
  const dialog = root?.querySelector<HTMLElement>('[role="dialog"]');
  return dialog ? Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)) : [];
}

export function RecoverFocusScope({ view, children }: { view: string; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  // 浮層打開前焦點在哪（資料集的入口鈕），關閉時送回去。
  useEffect(() => {
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (origin && origin.isConnected) origin.focus();
    };
  }, []);

  // 開啟、以及清單與總頁互換時，焦點進到浮層（換畫面時原本聚焦的按鈕已被移除）。
  useEffect(() => {
    focusables(rootRef.current)[0]?.focus();
  }, [view]);

  // Tab：浮層開著期間聽整個頁面（焦點掉到浮層外時，浮層上的監聽接不到）。
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = focusables(rootRef.current);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof HTMLElement && items.includes(active);
      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // 浮層內有焦點的元素被移除（例如放回卡片後那一列消失）：焦點移回浮層內。
  useEffect(() => {
    const dialog = rootRef.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && dialog.contains(active)) return;
      if (active && active !== document.body) return; // 焦點在別處（如 toast 的復原鈕）就不搶
      focusables(rootRef.current)[0]?.focus();
    });
    observer.observe(dialog, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [view]);

  return (
    <div ref={rootRef} style={{ display: 'contents' }}>
      {children}
    </div>
  );
}
