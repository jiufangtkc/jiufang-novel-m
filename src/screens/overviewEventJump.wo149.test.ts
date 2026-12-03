import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { chapterEventsView, type OverviewEvent, type PanelSections } from '../domain/overview';
import { anchorForOpen, type ChapterCardRect } from './overviewEntry';
import { OverviewEventPanel } from './OverviewEventPanel';
import { OverviewEventsBlock } from './OverviewEventsBlock';
import {
  clickOpensPanel,
  readOpenEventId,
  resolveOpenEvent,
  timelineOpenTarget,
} from './timelineOpenEvent';

/**
 * WO-149 追加 1「點事件跳到時間軸」的測試。
 *
 * 涵蓋層級（老實說明）：本機沒有 Chromium、也沒有 jsdom，所以這裡是
 * 「純函式」＋「react-dom/server 靜態轉文字的結構檢查」＋「原始碼接線檢查」。
 * 做不到：真的點擊、冒泡行為、react-router 實際導頁、時間軸真的捲到那張卡（scrollIntoView）。
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

function ev(id: string, position: number, title = `事件 ${id}`): OverviewEvent {
  return { id, title, storyTime: position === 1 ? '' : '清晨', storyPosition: position, chapterId: 'c1' };
}

describe('純函式：由事件 id 算出導去的路徑與 state', () => {
  it('路徑是 /p/:id/cards/timeline，state 只帶 openEventId', () => {
    expect(timelineOpenTarget('p9', 'e3')).toEqual({ path: '/p/p9/cards/timeline', state: { openEventId: 'e3' } });
  });
  it('readOpenEventId：只認非空字串', () => {
    expect(readOpenEventId({ openEventId: 'e3' })).toBe('e3');
    expect(readOpenEventId({ openEventId: '' })).toBeNull();
    expect(readOpenEventId({ openEventId: 5 })).toBeNull();
    expect(readOpenEventId(null)).toBeNull();
    expect(readOpenEventId(undefined)).toBeNull();
    expect(readOpenEventId('x')).toBeNull();
  });
});

describe('時間軸端：決定要預選的事件（存在就選、不存在回 null、只消費一次）', () => {
  const ids = ['e1', 'e2', 'e3'];
  it('事件存在：回該 id，並要求清掉 state', () => {
    expect(resolveOpenEvent({ openEventId: 'e2' }, ids)).toEqual({ openId: 'e2', consume: true });
  });
  it('事件不存在（例如剛被刪掉）：openId 為 null，但仍要清掉 state，不拋錯', () => {
    expect(resolveOpenEvent({ openEventId: 'gone' }, ids)).toEqual({ openId: null, consume: true });
    expect(resolveOpenEvent({ openEventId: 'e1' }, [])).toEqual({ openId: null, consume: true });
  });
  it('沒有請求（一般進時間軸、或 state 已清成 null）：什麼都不做', () => {
    expect(resolveOpenEvent(null, ids)).toEqual({ openId: null, consume: false });
    expect(resolveOpenEvent({}, ids)).toEqual({ openId: null, consume: false });
  });
  it('只消費一次：清掉後（state = null）再算一次不會重選', () => {
    const first = resolveOpenEvent({ openEventId: 'e2' }, ids);
    expect(first.openId).toBe('e2');
    expect(resolveOpenEvent(null, ids).openId).toBeNull();
  });
});

describe('俯瞰端：事件區塊結構', () => {
  const events = chapterEventsView([ev('e1', 1, '第 1 件【範例】事件 1'), ev('e2', 2)]);
  const html = renderToStaticMarkup(
    createElement(OverviewEventsBlock, {
      chapterId: 'c1',
      chapterTitle: '第三十三章',
      events,
      onOpenPanel: vi.fn(),
      onOpenEvent: vi.fn(),
    }),
  );

  it('外層是 div，不是 button；開面板按鈕保留 data-testid 與 aria-label', () => {
    expect(html.startsWith('<div class="overview-events"')).toBe(true);
    expect(html).toMatch(/<button[^>]*data-testid="overview-events-c1"/);
    expect(html).toContain('aria-label="「第三十三章」的事件點"');
    expect(html).toContain('事件點 2');
  });
  it('每個事件是獨立的按鈕，有自己的 data-testid 與無障礙名稱', () => {
    expect(html).toMatch(/<button[^>]*data-testid="overview-event-open-e1"/);
    expect(html).toMatch(/<button[^>]*data-testid="overview-event-open-e2"/);
    expect(html).toContain('aria-label="在時間軸開啟事件點「第 1 件【範例】事件 1」"');
    // 開面板按鈕與事件按鈕是不同元素
    expect(html.match(/<button/g)).toHaveLength(3);
  });
  it('沒有按鈕套按鈕', () => {
    expect(html).not.toMatch(/<button(?:(?!<\/button>)[\s\S])*<button/);
  });
  it('「還有 N 個」仍在區塊內（點它走區塊空白處的開面板）', () => {
    const many = chapterEventsView(Array.from({ length: 9 }, (_, i) => ev(`m${i}`, i + 1)));
    const out = renderToStaticMarkup(
      createElement(OverviewEventsBlock, {
        chapterId: 'c1',
        chapterTitle: '章',
        events: many,
        onOpenPanel: vi.fn(),
        onOpenEvent: vi.fn(),
      }),
    );
    expect(out).toContain('overview-events-more');
  });
  it('沒有事件：仍是單一「連事件點」按鈕（開面板）', () => {
    const out = renderToStaticMarkup(
      createElement(OverviewEventsBlock, {
        chapterId: 'c2',
        chapterTitle: '第二章',
        events: chapterEventsView([]),
        onOpenPanel: vi.fn(),
        onOpenEvent: vi.fn(),
      }),
    );
    expect(out.startsWith('<button')).toBe(true);
    expect(out).toContain('data-testid="overview-events-c2"');
    expect(out).toContain('連事件點');
    expect(out).not.toContain('overview-event-open-');
  });
});

describe('區塊點擊：只有不在按鈕內才開面板', () => {
  it('點在按鈕內（closest 找到 button）不開；空白處開', () => {
    expect(clickOpensPanel({ closest: () => ({}) })).toBe(false);
    expect(clickOpensPanel({ closest: () => null })).toBe(true);
    expect(clickOpensPanel(null)).toBe(true);
  });
});

describe('面板：事件名稱是按鈕，動作按鈕不變', () => {
  const sections: PanelSections = {
    linked: [ev('e1', 1, '火災')],
    unlinked: [ev('e2', 2, '相遇')],
    other: [{ chapterId: 'c9', event: ev('e3', 3, '離別') }],
  };
  const html = renderToStaticMarkup(
    createElement(OverviewEventPanel, {
      chapterId: 'c1',
      chapterTitle: '第一章',
      sections,
      chapterLabelOf: () => '第九章',
      placement: 'side',
      onLink: vi.fn(),
      onUnlink: vi.fn(),
      onOpenEvent: vi.fn(),
      onAddInTimeline: vi.fn(),
      onClose: vi.fn(),
    }),
  );
  it('每個事件名稱是獨立按鈕，名稱文字在按鈕內', () => {
    for (const [id, title] of [['e1', '火災'], ['e2', '相遇'], ['e3', '離別']]) {
      expect(html).toMatch(new RegExp(`<button[^>]*data-testid="overview-panel-open-${id}"[^>]*>${title}</button>`));
      expect(html).toContain(`aria-label="在時間軸開啟事件點「${title}」"`);
    }
  });
  it('原本的動作按鈕仍在（取消連結、連到這章、移到這章），沒有按鈕套按鈕', () => {
    expect(html).toContain('data-testid="overview-panel-unlink-e1"');
    expect(html).toContain('data-testid="overview-panel-link-e2"');
    expect(html).toContain('data-testid="overview-panel-move-e3"');
    expect(html).not.toMatch(/<button(?:(?!<\/button>)[\s\S])*<button/);
  });
});

describe('離開前存 anchor：存的是「當下」最上方章', () => {
  const rects: ChapterCardRect[] = [
    { id: 'c31', offsetTop: 0, offsetHeight: 300 },
    { id: 'c32', offsetTop: 300, offsetHeight: 300 },
    { id: 'c33', offsetTop: 600, offsetHeight: 300 },
  ];
  it('當下量到的優先於過期的記憶值（跳去時間軸前用的就是這個）', () => {
    expect(anchorForOpen(rects, 640, 'c31')).toBe('c33');
  });
  it('量不到才用記憶值', () => {
    expect(anchorForOpen(null, 0, 'c32')).toBe('c32');
  });
});

describe('原始碼接線', () => {
  const screen = read('./OverviewScreen.tsx');
  const timeline = read('./TimelineScreen.tsx');
  const block = read('./OverviewEventsBlock.tsx');
  const panel = read('./OverviewEventPanel.tsx');

  it('openNode 與 openEvent 共用同一段存 anchor 的邏輯（不複製貼上）', () => {
    expect(screen).toContain('const saveAnchorBeforeLeave = useCallback');
    expect(screen.match(/saveAnchorBeforeLeave\(\)/g)).toHaveLength(2);
    expect(screen.match(/anchorForOpen\(/g)).toHaveLength(2); // onScroll 一次、共用函式一次
    expect(screen).toContain('timelineOpenTarget(projectId, eventId)');
    expect(screen).toContain('navigate(target.path, { state: target.state })');
    expect(screen).toContain('onOpenEvent={openEvent}');
  });
  it('事件區塊不再是整顆 button、面板名稱接 onOpenEvent', () => {
    expect(block).toContain('<div className="overview-events"');
    expect(block).toContain('clickOpensPanel(');
    expect(panel).toContain('onClick={() => onOpenEvent(event.id)}');
  });
  it('時間軸：讀 location.state、用 handleOpenCard 打開、只消費一次（replace + state: null）、不改 deletedIds 等舊行為', () => {
    expect(timeline).toContain('useLocation()');
    expect(timeline).toContain('resolveOpenEvent(location.state');
    expect(timeline).toContain('navigate(location.pathname + location.search, { replace: true, state: null })');
    expect(timeline).toContain('openCardRef.current = handleOpenCard');
    expect(timeline).toContain("scrollIntoView({ block: 'nearest' })");
    expect(timeline).toContain('const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set());');
  });
  it('不碰 navMemory 行為（TimelineScreen 的 navMemory 引用與原本相同）', () => {
    expect(timeline).toContain("import { clearCardDraft, getCardDraft, patchCardsPlace, saveCardDraft } from '../state/navMemory';");
  });
});
