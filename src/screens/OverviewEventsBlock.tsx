import type { MouseEvent } from 'react';
import {
  OVERVIEW_CONNECT_EVENT,
  OVERVIEW_EVENT_EMPTY_TIME,
  overviewEventCount,
  overviewEventOpenAria,
  overviewEventsAria,
  overviewMoreEvents,
  overviewStoryPosition,
} from '../copy/overviewCopy';
import type { ChapterEventsView } from '../domain/overview';
import { clickOpensPanel } from './timelineOpenEvent';

export interface OverviewEventsBlockProps {
  chapterId: string;
  chapterTitle: string;
  events: ChapterEventsView;
  onOpenPanel: (chapterId: string) => void;
  /** 點某一個事件：到時間軸打開它。 */
  onOpenEvent: (eventId: string) => void;
}

/**
 * 章卡的事件點區塊。
 * 結構（不能按鈕套按鈕）：外層 div ＋ 一顆「開面板」按鈕（標題）＋ 每個事件一顆獨立按鈕。
 * 點區塊空白處（不在任何按鈕內）仍開面板；事件按鈕自己處理，不冒泡成開面板。
 */
export function OverviewEventsBlock({ chapterId, chapterTitle, events, onOpenPanel, onOpenEvent }: OverviewEventsBlockProps) {
  if (events.total === 0) {
    return (
      <button
        type="button"
        className="overview-events is-connect"
        data-testid={`overview-events-${chapterId}`}
        aria-label={overviewEventsAria(chapterTitle)}
        onClick={() => onOpenPanel(chapterId)}
      >
        {OVERVIEW_CONNECT_EVENT}
      </button>
    );
  }
  const onBlockClick = (event: MouseEvent<HTMLDivElement>) => {
    if (clickOpensPanel(event.target as Element | null)) onOpenPanel(chapterId);
  };
  return (
    // 空白處點擊只是滑鼠的便利；鍵盤與讀屏走裡面的「開面板」按鈕。
    <div className="overview-events" onClick={onBlockClick}>
      <button
        type="button"
        className="overview-events-open"
        data-testid={`overview-events-${chapterId}`}
        aria-label={overviewEventsAria(chapterTitle)}
        onClick={() => onOpenPanel(chapterId)}
      >
        <span className="overview-events-title">{overviewEventCount(events.total)}</span>
      </button>
      {events.items.map((event) => (
        <button
          key={event.id}
          type="button"
          className="overview-event-item overview-event-open"
          data-testid={`overview-event-open-${event.id}`}
          aria-label={overviewEventOpenAria(event.title)}
          onClick={() => onOpenEvent(event.id)}
        >
          <span className="overview-event-pos">{overviewStoryPosition(event.storyPosition)}</span>
          <span className="overview-event-name">{event.title}</span>
          <span className={event.storyTime === '' ? 'overview-event-time is-empty' : 'overview-event-time'}>
            {event.storyTime === '' ? OVERVIEW_EVENT_EMPTY_TIME : event.storyTime}
          </span>
        </button>
      ))}
      {events.more > 0 ? <span className="overview-events-more">{overviewMoreEvents(events.more)}</span> : null}
    </div>
  );
}
