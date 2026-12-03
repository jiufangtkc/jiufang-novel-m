import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import type { FileCard } from '../db/projectFile';
import { CATEGORY_TIMELINE } from '../domain/cardCategories';
import { LayoutProvider, type LayoutMode } from '../layout';
import { reduce, SampleProvider, type SampleState } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { OverviewScreen } from './OverviewScreen';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const BOOK = 'p-ov-screen';

function nodes(): ChapterNode[] {
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '【範例】第一卷',
      children: [
        {
          id: 'c1',
          type: 'file',
          title: '第一章　清晨的書房',
          progress: 'Final',
          content: '正文。',
          sceneSummary: '主角醒來',
          children: [{ id: 's1', type: 'scene', title: '第一幕', content: '幕。', progress: 'Draft' }],
        },
        { id: 'c2', type: 'file', title: '第二章　偵探上岸', content: '' },
      ],
    },
  ];
}

function ev(id: string, order: number, chapterId: string | null): FileCard {
  return {
    id,
    parent_id: null,
    category: CATEGORY_TIMELINE,
    title: `【範例】事件${order}`,
    content: '',
    color: '#3C3F41',
    is_collapsed: 0,
    sort_order: order,
    timelineOrder: order,
    storyTime: '',
    chapterId,
  };
}

function stateWith(tree: ChapterNode[], cards: FileCard[]): SampleState {
  let state = demoFixtureState(new Date('2026-12-02T09:00:00Z'));
  state = reduce(state, { type: 'add-project', id: BOOK, title: '【範例】俯瞰稿', shape: 'novel' });
  state = reduce(state, { type: 'set-nodes', projectId: BOOK, nodes: tree });
  state = reduce(state, { type: 'set-cards', projectId: BOOK, cards });
  return state;
}

function render(mode: LayoutMode, state: SampleState): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: state },
      createElement(
        LayoutProvider,
        { initialMode: mode, initialWideColumns: mode === 'wide' ? 'both' : null },
        createElement(
          MemoryRouter,
          { initialEntries: [`/p/${BOOK}/overview`] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: '/p/:projectId/overview', element: createElement(OverviewScreen) }),
          ),
        ),
      ),
    ),
  );
}

describe('WO-149 俯瞰頁靜態結構', () => {
  it('電腦與平板：卷標題、章卡、幕小列、狀態、字數、事件點區塊', () => {
    const state = stateWith(nodes(), [ev('e1', 1, 'c1'), ev('e2', 2, 'c1'), ev('e3', 3, null)]);
    for (const mode of ['medium', 'wide'] as const) {
      const html = render(mode, state);
      expect(html, mode).toContain('data-testid="overview-screen"');
      expect(html).toContain('回寫作');
      expect(html).toContain('章＋幕');
      expect(html).toContain('只看章');
      expect(html).toContain('data-testid="overview-card-c1"');
      expect(html).toContain('data-testid="overview-card-c2"');
      expect(html).toContain('data-testid="overview-scene-s1"');
      expect(html).toContain('完稿');
      expect(html).toContain('草稿');
      expect(html).toContain('2 章・');
      expect(html).toContain('事件點 2');
      expect(html).toContain('連事件點'); // c2 沒連事件
      expect(html).toContain('主角醒來');
      expect(html).not.toContain('data-testid="overview-no-events"');
      // 沒開面板、沒有復原提示列
      expect(html).not.toContain('data-testid="overview-panel"');
      expect(html).not.toContain('data-testid="overview-notice"');
    }
  });

  it('時間軸沒有任何事件：卡片不放事件點區塊，頁首下方出現說明與「去時間軸」', () => {
    const html = render('wide', stateWith(nodes(), []));
    expect(html).toContain('data-testid="overview-no-events"');
    expect(html).toContain('這本書的時間軸還沒有事件');
    expect(html).toContain('去時間軸');
    expect(html).not.toContain('連事件點');
    expect(html).not.toContain('data-testid="overview-events-c1"');
  });

  it('沒有任何章：置中說明加「去寫作」，沒有檢視切換', () => {
    const html = render('wide', stateWith([{ id: 'v', type: 'folder', title: '空卷', children: [] }], []));
    expect(html).toContain('data-testid="overview-empty"');
    expect(html).toContain('這份稿子還沒有章');
    expect(html).toContain('去寫作');
    expect(html).not.toContain('data-testid="overview-view-full"');
    expect(html).not.toContain('data-testid="overview-no-events"');
  });

  it('單篇稿只畫一張卡', () => {
    const html = render('wide', stateWith([{ id: 'only', type: 'file', title: '單篇', content: '字' }], []));
    expect(html.match(/data-testid="overview-card-/g)).toHaveLength(1);
  });

  it('手機直拿、手機橫拿進入：不畫俯瞰（會被導回寫作頁大綱分頁）', () => {
    const state = stateWith(nodes(), []);
    expect(render('phone-portrait', state)).toBe('');
    expect(render('phone-landscape', state)).toBe('');
  });
});

describe('WO-149 原始碼層檢查', () => {
  const screen = read('./OverviewScreen.tsx');
  const panel = read('./OverviewEventPanel.tsx');
  const write = read('./WriteScreen.tsx');
  const editor = read('./EditorPane.tsx');

  it('離開條件只看寬度：用 shouldLeaveOverview(width)，不用 mode／isPhone 當離開條件', () => {
    expect(screen).toContain('shouldLeaveOverview(width)');
    expect(screen).toContain('shouldRedirectOnEnter(mode)');
    expect(screen).not.toContain('isPhone');
    expect(screen).not.toMatch(/shouldLeaveOverview\([^)]*(?:innerHeight|visualViewport|mode)/);
    // 面板形式與欄數也只用寬度
    expect(screen).toContain('overviewPanelPlacement(width)');
    expect(screen).toContain('overviewColumns(width,');
  });

  it('離開走大綱分頁（saveTreeTab outline）、不呼叫 toggleNode、不動 sidePanels、不進專注模式', () => {
    expect(screen).toContain("saveTreeTab(sessionStoreOrNull(), projectId, 'outline')");
    expect(screen).not.toContain('toggleNode');
    expect(screen).not.toContain('sidePanels');
    expect(screen).not.toMatch(/focusMode|useFocusEscape|focusEscape/);
  });

  it('摘要走 setSceneSummary；連結只走 applyChapterLink（updateCard），面板不直接寫資料', () => {
    expect(screen).toContain('actions.setSceneSummary(projectId, id, text)');
    expect(screen).toContain('applyChapterLink(');
    expect(screen).not.toMatch(/actions\.(setCards|updateCard)\(/);
    expect(panel).not.toMatch(/actions|updateCard|setCards/);
  });

  it('偏好用獨立 key，不碰 NavMemory 結構', () => {
    expect(screen).toContain('loadOverviewPrefs');
    expect(screen).not.toMatch(/writeNavMemory|updateNavMemory/);
    expect(read('../state/navMemory.ts')).not.toMatch(/overview/i);
  });

  it('效能防線：寫作頁與正文輸入路徑不引用任何俯瞰計算', () => {
    for (const source of [write, editor]) {
      expect(source).not.toMatch(/domain\/overview|OverviewScreen|overviewPrefs|overviewLink/);
    }
  });

  it('俯瞰卡片用 content-visibility 避免兩百章一次畫全部', () => {
    const css = read('./overviewScreen.css');
    expect(css).toContain('content-visibility: auto');
    expect(css).toContain('contain-intrinsic-size');
  });

  it('導覽六格樣式：中等 6 欄、預設 5 欄；路由已註冊', () => {
    const css = read('../styles/global.css');
    expect(css).toMatch(/\.bottom-nav \{\s*display: grid;\s*grid-template-columns: repeat\(5, 1fr\);/);
    expect(css).toContain('html[data-layout="medium"] .bottom-nav { display: grid; }');
    expect(css).toContain('html[data-layout="medium"] .bottom-nav { grid-template-columns: repeat(6, 1fr); }');
    expect(read('../App.tsx')).toContain('path="overview"');
  });

  it('新增的產品檔沒有簡體字', () => {
    const simplified = [
      0x8f6f, 0x8ba4, 0x89c6, 0x9891, 0x8fd9, 0x4e2a, 0x4eec, 0x8bf4, 0x65f6, 0x4e3a, 0x53d1, 0x4f1a, 0x70b9, 0x51fb,
      0x8bbe, 0x9009, 0x62e9, 0x7ec4, 0x7ec7, 0x7ea7, 0x7ed3, 0x6784, 0x5f55, 0x8f93, 0x8ba9, 0x8fd8, 0x6863, 0x89c8,
      0x5e94, 0x603b, 0x5173, 0x5f00, 0x5b9e, 0x6837, 0x7ecf, 0x8fc7, 0x65e0, 0x52a8, 0x9875, 0x590d, 0x5220, 0x5bfc,
    ].map((code) => String.fromCharCode(code));
    const files = [
      '../domain/overview.ts',
      '../copy/overviewCopy.ts',
      '../state/overviewLink.ts',
      './OverviewScreen.tsx',
      './OverviewEventPanel.tsx',
      './overviewPrefs.ts',
      './overviewScreen.css',
    ];
    for (const file of files) {
      const text = read(file);
      for (const ch of simplified) expect(text, `${file} 含簡體字 ${ch}`).not.toContain(ch);
    }
  });
});
