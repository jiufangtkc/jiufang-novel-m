import {
  OVERVIEW_EVENT_EMPTY_TIME,
  OVERVIEW_PANEL_ADD_IN_TIMELINE,
  OVERVIEW_PANEL_CLOSE_ARIA,
  OVERVIEW_PANEL_DONE,
  OVERVIEW_PANEL_HANDLE_ARIA,
  OVERVIEW_PANEL_HINT,
  OVERVIEW_PANEL_LINK,
  OVERVIEW_PANEL_LINKED,
  OVERVIEW_PANEL_MOVE,
  OVERVIEW_PANEL_OTHER,
  OVERVIEW_PANEL_SECTION_EMPTY,
  OVERVIEW_PANEL_UNLINK,
  OVERVIEW_PANEL_UNLINKED,
  overviewEventOpenAria,
  overviewPanelTitle,
  overviewStoryPosition,
} from '../copy/overviewCopy';
import { CloseIcon } from '../components/Icons';
import type { OverviewEvent, OverviewPanelPlacement, PanelSections } from '../domain/overview';

export interface OverviewEventPanelProps {
  chapterId: string;
  chapterTitle: string;
  sections: PanelSections;
  /** 章 id → 顯示用的章名（「連在其他章」那一段標出它現在在哪一章）。 */
  chapterLabelOf: (chapterId: string) => string;
  placement: OverviewPanelPlacement;
  onLink: (eventId: string) => void;
  onUnlink: (eventId: string) => void;
  /** 點事件名稱：到時間軸打開該事件（不先關面板）。 */
  onOpenEvent: (eventId: string) => void;
  onAddInTimeline: () => void;
  onClose: () => void;
}

type RowAction = 'link' | 'unlink' | 'move';

function actionLabel(action: RowAction): string {
  if (action === 'unlink') return OVERVIEW_PANEL_UNLINK;
  if (action === 'move') return OVERVIEW_PANEL_MOVE;
  return OVERVIEW_PANEL_LINK;
}

function EventRow({
  event,
  action,
  where,
  onAct,
  onOpenEvent,
}: {
  event: OverviewEvent;
  action: RowAction;
  where?: string;
  onAct: () => void;
  onOpenEvent: (eventId: string) => void;
}) {
  return (
    <li className="overview-panel-row" data-testid={`overview-panel-event-${event.id}`}>
      <div className="overview-panel-event">
        <span className="overview-event-pos">{overviewStoryPosition(event.storyPosition)}</span>
        <button
          type="button"
          className="overview-panel-event-title"
          data-testid={`overview-panel-open-${event.id}`}
          aria-label={overviewEventOpenAria(event.title)}
          onClick={() => onOpenEvent(event.id)}
        >
          {event.title}
        </button>
        <span className={event.storyTime === '' ? 'overview-event-time is-empty' : 'overview-event-time'}>
          {event.storyTime === '' ? OVERVIEW_EVENT_EMPTY_TIME : event.storyTime}
        </span>
        {where ? <span className="overview-panel-where">{where}</span> : null}
      </div>
      <button
        type="button"
        className={action === 'unlink' ? 'overview-panel-btn is-quiet' : 'overview-panel-btn'}
        data-testid={`overview-panel-${action}-${event.id}`}
        onClick={onAct}
      >
        {actionLabel(action)}
      </button>
    </li>
  );
}

/**
 * 事件點面板：三段（已連到這章／還沒連到任何章／連在其他章）。
 * 寬度 ≥ 1024 在右側，否則是底部面板（約六成高；把手、右上 ✕、「完成」、點外面暗處皆可關）。
 * 面板只送出「連到這章／取消連結」；驗證與寫入由 OverviewScreen 走 applyChapterLink。
 */
export function OverviewEventPanel({
  chapterId,
  chapterTitle,
  sections,
  chapterLabelOf,
  placement,
  onLink,
  onUnlink,
  onOpenEvent,
  onAddInTimeline,
  onClose,
}: OverviewEventPanelProps) {
  const body = (
    <>
      <header className="overview-panel-head">
        <h2 className="overview-panel-title">{overviewPanelTitle(chapterTitle)}</h2>
        <button
          type="button"
          className="icon-button overview-panel-close"
          aria-label={OVERVIEW_PANEL_CLOSE_ARIA}
          data-testid="overview-panel-close"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </header>
      <div className="overview-panel-scroll">
        <p className="overview-panel-hint" data-testid="overview-panel-hint">
          {OVERVIEW_PANEL_HINT}
        </p>
        <section className="overview-panel-section" aria-labelledby="overview-panel-linked">
          <h3 id="overview-panel-linked">{OVERVIEW_PANEL_LINKED}</h3>
          {sections.linked.length === 0 ? (
            <p className="overview-panel-empty">{OVERVIEW_PANEL_SECTION_EMPTY}</p>
          ) : (
            <ul className="overview-panel-list" data-testid="overview-panel-linked">
              {sections.linked.map((event) => (
                <EventRow key={event.id} event={event} action="unlink" onAct={() => onUnlink(event.id)} onOpenEvent={onOpenEvent} />
              ))}
            </ul>
          )}
        </section>
        <section className="overview-panel-section" aria-labelledby="overview-panel-unlinked">
          <h3 id="overview-panel-unlinked">{OVERVIEW_PANEL_UNLINKED}</h3>
          {sections.unlinked.length === 0 ? (
            <p className="overview-panel-empty">{OVERVIEW_PANEL_SECTION_EMPTY}</p>
          ) : (
            <ul className="overview-panel-list" data-testid="overview-panel-unlinked">
              {sections.unlinked.map((event) => (
                <EventRow key={event.id} event={event} action="link" onAct={() => onLink(event.id)} onOpenEvent={onOpenEvent} />
              ))}
            </ul>
          )}
        </section>
        <section className="overview-panel-section" aria-labelledby="overview-panel-other">
          <h3 id="overview-panel-other">{OVERVIEW_PANEL_OTHER}</h3>
          {sections.other.length === 0 ? (
            <p className="overview-panel-empty">{OVERVIEW_PANEL_SECTION_EMPTY}</p>
          ) : (
            <ul className="overview-panel-list" data-testid="overview-panel-other">
              {sections.other.map((item) => (
                <EventRow
                  key={item.event.id}
                  event={item.event}
                  action="move"
                  where={chapterLabelOf(item.chapterId)}
                  onAct={() => onLink(item.event.id)}
                  onOpenEvent={onOpenEvent}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
      <footer className="overview-panel-foot">
        <button type="button" className="overview-panel-btn is-quiet" data-testid="overview-panel-add" onClick={onAddInTimeline}>
          {OVERVIEW_PANEL_ADD_IN_TIMELINE}
        </button>
        <button type="button" className="overview-panel-btn is-primary" data-testid="overview-panel-done" onClick={onClose}>
          {OVERVIEW_PANEL_DONE}
        </button>
      </footer>
    </>
  );

  if (placement === 'side') {
    return (
      <aside
        className="overview-panel is-side"
        role="dialog"
        aria-modal="false"
        aria-label={overviewPanelTitle(chapterTitle)}
        data-testid="overview-panel"
        data-placement="side"
        data-chapter-id={chapterId}
      >
        {body}
      </aside>
    );
  }

  return (
    <div className="overview-panel-backdrop" data-testid="overview-panel-backdrop" onClick={onClose}>
      <div
        className="overview-panel is-bottom"
        role="dialog"
        aria-modal="true"
        aria-label={overviewPanelTitle(chapterTitle)}
        data-testid="overview-panel"
        data-placement="bottom"
        data-chapter-id={chapterId}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="overview-panel-handle"
          aria-label={OVERVIEW_PANEL_HANDLE_ARIA}
          data-testid="overview-panel-handle"
          onClick={onClose}
        >
          <span aria-hidden="true" />
        </button>
        {body}
      </div>
    </div>
  );
}
