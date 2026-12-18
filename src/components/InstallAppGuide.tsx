import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  INSTALL_APP_GUIDE_CLOSE_ARIA,
  INSTALL_APP_GUIDE_CONFIRM,
  getInstallGuideContent,
  type InstallGuideStepIcon,
} from '../copy/installAppCopy';
import { MEDIUM_MIN_WIDTH, useLayout } from '../layout';
import type { DeviceKind } from '../layout/inputMode';
import type { InstallGuideKind } from '../pwa/installApp';
import { CloseIcon } from './Icons';

export type InstallGuidePresentation = 'sheet' | 'dialog';

export interface InstallGuideFallbackSignals {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  screenShortEdge?: number;
}

const DESKTOP_ONLY_GUIDES = new Set<InstallGuideKind>([
  'mac-safari',
  'firefox-windows',
  'firefox-desktop-other',
]);

/** 當 deviceKind 為 unknown 時讀取裝置與螢幕短邊訊號，供備援判斷面板形式。 */
export function readInstallGuideFallbackSignals(): InstallGuideFallbackSignals | null {
  if (typeof navigator === 'undefined') return null;
  const userAgent = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  let screenShortEdge: number | undefined;
  if (typeof window !== 'undefined') {
    const w = window.screen?.width;
    const h = window.screen?.height;
    if (
      typeof w === 'number' &&
      typeof h === 'number' &&
      Number.isFinite(w) &&
      Number.isFinite(h) &&
      w > 0 &&
      h > 0
    ) {
      screenShortEdge = Math.min(w, h);
    }
  }
  return { userAgent, platform, maxTouchPoints, screenShortEdge };
}

/**
 * 依裝置類型決定安裝說明面板形式：
 * - 手機（含橫放）用底部面板（sheet）
 * - 平板、電腦（含分割畫面與窄視窗）一律用置中小視窗（dialog）
 * - deviceKind 為 unknown 時依瀏覽器訊號與螢幕短邊備援，避免手機變置中或平板／電腦變底部面板
 */
export function resolveInstallGuidePresentation(input: {
  deviceKind: DeviceKind;
  isPhoneLayout: boolean;
  kind: InstallGuideKind;
  fallbackSignals?: InstallGuideFallbackSignals | null;
}): InstallGuidePresentation {
  if (input.deviceKind === 'phone') return 'sheet';
  if (input.deviceKind === 'tablet' || input.deviceKind === 'computer') return 'dialog';

  // deviceKind === 'unknown' 時避免手機變置中、也避免平板／電腦窄視窗變底部面板。
  if (DESKTOP_ONLY_GUIDES.has(input.kind)) return 'dialog';

  const sig = input.fallbackSignals;
  if (sig) {
    const ua = sig.userAgent;
    const plat = sig.platform;
    const touch = sig.maxTouchPoints;
    const isIpad =
      /iPad/i.test(ua) || ((/Macintosh|MacIntel/i.test(ua) || /Mac/i.test(plat)) && touch > 1);
    if (isIpad) return 'dialog';

    const isPhoneUa = /iPhone|iPod/i.test(ua) || (/Android/i.test(ua) && /Mobile/i.test(ua));
    if (isPhoneUa) return 'sheet';

    if (/Android/i.test(ua)) return 'dialog';

    const isDesktopUa =
      /Windows|Macintosh|Mac OS X|CrOS|X11|Linux x86_64/i.test(ua) ||
      /^Win|^Mac|^Linux x86_64/i.test(plat);
    if (isDesktopUa) return 'dialog';

    if (
      typeof sig.screenShortEdge === 'number' &&
      Number.isFinite(sig.screenShortEdge) &&
      sig.screenShortEdge > 0
    ) {
      return sig.screenShortEdge < MEDIUM_MIN_WIDTH ? 'sheet' : 'dialog';
    }
  }

  return input.isPhoneLayout ? 'sheet' : 'dialog';
}

const DIALOG_FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** Tab 在安裝說明面板內繞圈：回傳要改聚焦的索引；不需攔截就回 null。 */
export function installGuideTabTarget(
  count: number,
  activeIndex: number,
  shift: boolean,
): number | null {
  if (count === 0) return null;
  if (activeIndex < 0) return shift ? count - 1 : 0;
  if (shift && activeIndex === 0) return count - 1;
  if (!shift && activeIndex === count - 1) return 0;
  return null;
}

function StepIcon({ icon }: { icon: InstallGuideStepIcon }) {
  switch (icon) {
    case 'share':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3v11" />
          <path d="M8 7l4-4 4 4" />
          <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
        </svg>
      );
    case 'add-home':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="M12 8v8M8 12h8" />
        </svg>
      );
    case 'check':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      );
    case 'web-app':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
          <path d="M3.5 9h17" />
          <path d="M12 11.5v5M9.5 14h5" />
        </svg>
      );
    case 'menu':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="5.5" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="12" cy="18.5" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'info':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5" />
          <circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

export interface InstallAppGuideProps {
  kind: InstallGuideKind;
  onClose: () => void;
  /** 關閉後要還原焦點的元素；未傳入時還原掛載前的焦點元素。 */
  returnFocusTo?: HTMLElement | null;
}

/**
 * WO-169：「安裝成 App」各瀏覽器教學面板。
 * - 手機（含橫放）從底部升起；平板與電腦為置中小視窗。
 * - 手機橫放且含提醒框時改為左右兩欄，避免垂直空間不足。
 * - 開啟時焦點進面板，Tab 在面板內繞圈；「×」、「知道了」、點面板外、Esc 皆可關並還原原焦點。
 */
export function InstallAppGuide({ kind, onClose, returnFocusTo }: InstallAppGuideProps) {
  const { mode, isPhone, deviceKind } = useLayout();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const content = getInstallGuideContent(kind);
  const presentation = resolveInstallGuidePresentation({
    deviceKind,
    isPhoneLayout: isPhone,
    kind,
    fallbackSignals: deviceKind === 'unknown' ? readInstallGuideFallbackSignals() : null,
  });
  const landscapeSplit =
    presentation === 'sheet' && mode === 'phone-landscape' && Boolean(content.reminder);

  useEffect(() => {
    const previousFocus =
      returnFocusTo ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    titleRef.current?.focus();
    return () => {
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const trapTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE));
    const active = document.activeElement as HTMLElement | null;
    const target = installGuideTabTarget(
      items.length,
      active ? items.indexOf(active) : -1,
      event.shiftKey,
    );
    if (target !== null) {
      event.preventDefault();
      items[target]!.focus();
    }
  };

  return (
    <div
      className="install-guide-backdrop"
      role="presentation"
      data-testid="install-guide-backdrop"
      data-presentation={presentation}
      onClick={onClose}
    >
      <div
        className="install-guide-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-guide-title"
        data-testid="install-guide-dialog"
        data-presentation={presentation}
        data-guide-kind={kind}
        data-landscape-split={landscapeSplit ? 'true' : undefined}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={trapTab}
      >
        <div className="install-guide-header">
          <h2 id="install-guide-title" ref={titleRef} tabIndex={-1}>
            {content.title}
          </h2>
          <button
            type="button"
            className="icon-button install-guide-close"
            data-testid="install-guide-close"
            aria-label={INSTALL_APP_GUIDE_CLOSE_ARIA}
            onClick={onClose}
          >
            <CloseIcon size={20} />
          </button>
        </div>

        <div className="install-guide-layout">
          <ol className="install-guide-steps" data-numbered={content.numbered ? 'true' : 'false'}>
            {content.steps.map((step, index) => (
              <li key={index} className="install-guide-step" data-testid="install-guide-step">
                {content.numbered ? (
                  <span className="install-guide-num" aria-hidden="true">
                    {index + 1}
                  </span>
                ) : null}
                <span className="install-guide-icon" aria-hidden="true">
                  <StepIcon icon={step.icon} />
                </span>
                <div className="install-guide-step-copy">
                  <p className="install-guide-step-text">{step.text}</p>
                  {step.note ? (
                    <p className="install-guide-step-note">{step.note}</p>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>

          <div className="install-guide-side">
            {content.reminder ? (
              <div className="install-guide-reminder" data-testid="install-guide-reminder">
                <strong className="install-guide-reminder-label">{content.reminder.prefix}</strong>
                <span>{content.reminder.body}</span>
              </div>
            ) : null}
            <div className="install-guide-actions">
              <button
                type="button"
                className="button primary install-guide-confirm"
                data-testid="install-guide-confirm"
                onClick={onClose}
              >
                {INSTALL_APP_GUIDE_CONFIRM}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
