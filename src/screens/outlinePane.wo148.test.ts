import { readFileSync } from 'node:fs';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { buildOutlineRows } from '../domain/chapterOutline';
import { LayoutProvider, type LayoutMode } from '../layout';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { OutlinePane, OutlineRowView, type OutlineRowViewProps } from './OutlinePane';
import { WriteScreen } from './WriteScreen';
import {
  isTreeVisible,
  loadTreeTab,
  saveTreeTab,
  shouldCloseOverlayOnChapterChange,
  shouldMountOutline,
  tabAfterSearchLeft,
  treeTabKey,
} from './treeTab';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

function nodes(): ChapterNode[] {
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '【範例】第一卷',
      expanded: true,
      children: [
        {
          id: 'c1',
          type: 'file',
          title: '【範例】第一章',
          progress: 'Draft',
          content: '正文一。',
          sceneSummary: '自寫的摘要',
          children: [{ id: 's1', type: 'scene', title: '【範例】幕一', content: '幕的開頭。', progress: 'Final' }],
        },
        { id: 'c2', type: 'file', title: '【範例】第二章', progress: '1st Edit', content: '' },
      ],
    },
    { id: 'v2', type: 'folder', title: '【範例】第二卷', expanded: false, children: [] },
    { id: 'v3', type: 'folder', title: '【範例】第三卷', expanded: true, children: [] },
  ];
}

function html(list: ChapterNode[] = nodes()): string {
  return renderToStaticMarkup(
    createElement(OutlinePane, {
      nodes: list,
      onOpenNode: () => {},
      onToggleVolume: () => {},
      onSaveSummary: () => {},
    }),
  );
}

type Found = { props: Record<string, unknown> };

/** 不經瀏覽器，直接在 React 元素樹裡找 data-testid。 */
function findByTestId(root: ReactNode, testId: string): Found | null {
  if (Array.isArray(root)) {
    for (const child of root) {
      const hit = findByTestId(child, testId);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement(root)) return null;
  const props = root.props as Record<string, unknown>;
  if (props['data-testid'] === testId) return { props };
  return findByTestId(props.children as ReactNode, testId);
}

function rowProps(id: string, over: Partial<OutlineRowViewProps> = {}): OutlineRowViewProps {
  const row = buildOutlineRows(nodes()).find((item) => item.id === id)!;
  return {
    row,
    editing: false,
    onOpen: vi.fn(),
    onToggle: vi.fn(),
    onEdit: vi.fn(),
    onSave: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
}

describe('WO-148 大綱畫面（轉成文字檢查結構）', () => {
  it('依卷、章、幕順序，章名、摘要、進度、字數都在', () => {
    const out = html();
    const order = ['v1', 'c1', 's1', 'c2', 'v2', 'v3'].map((id) => out.indexOf(`data-testid="outline-row-${id}"`));
    expect(order.every((value, index) => value >= 0 && (index === 0 || value > order[index - 1]!))).toBe(true);
    expect(out).toContain('【範例】第一章');
    expect(out).toContain('自寫的摘要');
    expect(out).toContain('草稿');
    expect(out).toContain('完稿');
    expect(out).toContain('一修');
    expect(out).toContain('5 字');
    expect(out).toContain('role="region"');
    expect(out).toContain('aria-label="大綱"');
  });

  it('自寫摘要、開頭預覽、沒寫三種顯示，預覽有朗讀前綴不只靠顏色', () => {
    const out = html();
    expect(out).toMatch(/data-testid="outline-summary-c1" data-summary-kind="own"/);
    expect(out).toMatch(/data-testid="outline-summary-s1" data-summary-kind="preview"/);
    expect(out).toContain('幕的開頭。');
    expect(out).toContain('開頭預覽：');
    expect(out).toMatch(/data-testid="outline-summary-c2" data-summary-kind="empty"/);
    expect(out).toContain('還沒寫摘要');
    expect(out).toContain('寫摘要');
  });

  it('預覽文字不是自寫摘要：自寫的那顆沒有預覽前綴', () => {
    const out = html();
    const own = out.slice(out.indexOf('data-testid="outline-summary-c1"'), out.indexOf('data-testid="outline-row-s1"'));
    expect(own).toContain('摘要：');
    expect(own).not.toContain('開頭預覽：');
  });

  it('卷：收合時不放寫摘要入口；展開且沒摘要時只有小字「寫摘要」，沒有預覽也沒有「還沒寫摘要」', () => {
    const out = html();
    expect(out).not.toContain('data-testid="outline-summary-v2"');
    const v3 = out.slice(out.indexOf('data-testid="outline-row-v3"'));
    expect(v3).toContain('data-testid="outline-summary-v3"');
    expect(v3).toContain('寫摘要');
    expect(v3).not.toContain('還沒寫摘要');
    const v1 = out.slice(out.indexOf('data-testid="outline-row-v1"'), out.indexOf('data-testid="outline-row-c1"'));
    expect(v1).toContain('data-testid="outline-summary-v1"');
  });

  it('卷已有摘要時，收合也顯示', () => {
    const list = nodes();
    list[1]!.sceneSummary = '第二卷的梗概';
    expect(html(list)).toContain('第二卷的梗概');
  });

  it('不放拖曳把手；卷是展開收合按鈕', () => {
    const out = html();
    expect(out).not.toContain('tree-handle');
    expect(out).not.toContain('拖曳');
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain('aria-expanded="false"');
  });

  it('讀螢幕用字以節點名稱帶入', () => {
    const out = html();
    expect(out).toContain('aria-label="打開「【範例】第一章」接著寫"');
    expect(out).toContain('aria-label="編輯「【範例】第一章」的摘要"');
    expect(out).toContain('aria-label="打開「【範例】幕一」接著寫"');
  });

  it('每個章有兩顆分開的按鈕：標題、摘要', () => {
    const out = html();
    const li = out.slice(out.indexOf('data-testid="outline-row-c1"'), out.indexOf('data-testid="outline-row-s1"'));
    expect(li.match(/<button/g)).toHaveLength(2);
    expect(li).toContain('data-testid="outline-open-c1"');
    expect(li).toContain('data-testid="outline-summary-c1"');
  });

  it('完全沒有章時有說明文字；只有卷也不當機', () => {
    const empty = html([]);
    expect(empty).toContain('data-testid="outline-empty"');
    expect(empty).toContain('還沒有章');
    const onlyVolumes = html([{ id: 'v', type: 'folder', title: '【範例】卷', expanded: true, children: [] }]);
    expect(onlyVolumes).toContain('data-testid="outline-empty"');
    expect(onlyVolumes).toContain('【範例】卷');
  });

  it('單篇只有一章也列得出來、能寫摘要', () => {
    const out = html([{ id: 'only', type: 'file', title: '【範例】全文', content: '一些字。' }]);
    expect(out).not.toContain('data-testid="outline-empty"');
    expect(out).toContain('data-testid="outline-open-only"');
    expect(out).toContain('data-testid="outline-summary-only"');
  });
});

describe('WO-148 點擊分工（標題開章，摘要與卷名不開章）', () => {
  it('點章標題：帶出該節點 id 開章', () => {
    const props = rowProps('c1');
    (findByTestId(OutlineRowView(props), 'outline-open-c1')!.props.onClick as () => void)();
    expect(props.onOpen).toHaveBeenCalledWith('c1');
    expect(props.onEdit).not.toHaveBeenCalled();
    expect(props.onToggle).not.toHaveBeenCalled();
  });

  it('點幕標題：帶出幕的 id 開幕', () => {
    const props = rowProps('s1');
    (findByTestId(OutlineRowView(props), 'outline-open-s1')!.props.onClick as () => void)();
    expect(props.onOpen).toHaveBeenCalledWith('s1');
  });

  it('點摘要：只進入編輯，不開章', () => {
    for (const id of ['c1', 's1', 'c2']) {
      const props = rowProps(id);
      (findByTestId(OutlineRowView(props), `outline-summary-${id}`)!.props.onClick as () => void)();
      expect(props.onEdit).toHaveBeenCalledWith(id);
      expect(props.onOpen).not.toHaveBeenCalled();
    }
  });

  it('點卷名：只展開收合，不開章也不進編輯', () => {
    const props = rowProps('v1');
    (findByTestId(OutlineRowView(props), 'outline-toggle-v1')!.props.onClick as () => void)();
    expect(props.onToggle).toHaveBeenCalledWith('v1');
    expect(props.onOpen).not.toHaveBeenCalled();
    expect(props.onEdit).not.toHaveBeenCalled();
    expect(findByTestId(OutlineRowView(props), 'outline-open-v1')).toBeNull();
  });

  it('卷的「寫摘要」小字入口進入編輯，不開章', () => {
    const props = rowProps('v3');
    (findByTestId(OutlineRowView(props), 'outline-summary-v3')!.props.onClick as () => void)();
    expect(props.onEdit).toHaveBeenCalledWith('v3');
    expect(props.onOpen).not.toHaveBeenCalled();
  });
});

describe('WO-148 寫作頁分頁與記憶', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T04:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function renderWrite(mode: LayoutMode): string {
    return renderToStaticMarkup(
      createElement(
        SampleProvider,
        { initialState: demoFixtureState() },
        createElement(
          LayoutProvider,
          { initialMode: mode, initialWideColumns: mode === 'wide' ? 'both' : null, initialPanels: mode === 'wide' ? { left: true } : {} },
          createElement(
            MemoryRouter,
            { initialEntries: ['/p/fog/write/ch-1'] },
            createElement(
              Routes,
              null,
              createElement(Route, { path: '/p/:projectId/write/:chapterId?', element: createElement(WriteScreen) }),
            ),
          ),
        ),
      ),
    );
  }

  it('分頁順序為 目錄、大綱、搜尋；每種版面都有「大綱」分頁', () => {
    for (const mode of ['phone-portrait', 'phone-landscape', 'medium', 'wide'] as const) {
      const out = renderWrite(mode);
      const tree = out.indexOf('data-testid="tree-tab-tree"');
      const outline = out.indexOf('data-testid="tree-tab-outline"');
      const search = out.indexOf('data-testid="tree-tab-search"');
      expect(tree).toBeGreaterThan(0);
      expect(outline).toBeGreaterThan(tree);
      expect(search).toBeGreaterThan(outline);
      expect(out).toMatch(/data-testid="tree-tab-outline"[^>]*>[\s\S]*?大綱<\/button>/);
    }
  });

  it('預設停在目錄：大綱沒有掛載，所以不算字數、不畫大綱', () => {
    const out = renderWrite('wide');
    expect(out).toContain('data-testid="tree-tab-tree"');
    expect(out).not.toContain('data-testid="outline-pane"');
    expect(out).not.toContain('data-testid="outline-tools"');
    expect(out).toContain('data-testid="organize-toggle"');
  });

  it('三個分頁的記憶：tree／outline／search 都讀得回來，舊值（tree、outline）相容，亂值回到目錄', () => {
    const data = new Map<string, string>();
    const store = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    };
    for (const tab of ['tree', 'outline', 'search'] as const) {
      saveTreeTab(store, 'fog', tab);
      expect(loadTreeTab(store, 'fog')).toBe(tab);
    }
    data.set(treeTabKey('old'), 'outline');
    expect(loadTreeTab(store, 'old')).toBe('outline');
    data.set(treeTabKey('old'), 'tree');
    expect(loadTreeTab(store, 'old')).toBe('tree');
    data.set(treeTabKey('old'), '亂寫的');
    expect(loadTreeTab(store, 'old')).toBe('tree');
  });

  it('目錄看不看得到：手機直拿選章後被正文取代；橫拿與中等選章後看抽屜；寬版看左欄', () => {
    expect(isTreeVisible('phone-portrait', false, false)).toBe(true);
    expect(isTreeVisible('phone-portrait', true, true)).toBe(false);
    for (const mode of ['phone-landscape', 'medium']) {
      expect(isTreeVisible(mode, false, false)).toBe(true);
      expect(isTreeVisible(mode, true, false)).toBe(false);
      expect(isTreeVisible(mode, true, true)).toBe(true);
    }
    expect(isTreeVisible('wide', false, true)).toBe(true);
    expect(isTreeVisible('wide', false, false)).toBe(false);
    expect(isTreeVisible('wide', true, false)).toBe(false);
  });

  it('記住的是大綱但目錄看不到（收起、被正文取代、抽屜關閉）時不掛載；看得到才掛載', () => {
    const base = { treeVisible: true, organizing: false, searchInLeft: false, tab: 'outline' as const };
    expect(shouldMountOutline(base)).toBe(true);
    expect(shouldMountOutline({ ...base, treeVisible: false })).toBe(false);
    expect(shouldMountOutline({ ...base, organizing: true })).toBe(false);
    expect(shouldMountOutline({ ...base, searchInLeft: true })).toBe(false);
    expect(shouldMountOutline({ ...base, tab: 'tree' })).toBe(false);
    expect(shouldMountOutline({ ...base, tab: 'search' })).toBe(false);
    // 手機直拿從大綱點章進正文：目錄被取代，大綱卸載（記住的分頁仍是 outline）
    const phoneInBody = isTreeVisible('phone-portrait', true, false);
    expect(shouldMountOutline({ ...base, treeVisible: phoneInBody })).toBe(false);
    expect(shouldMountOutline({ ...base, treeVisible: isTreeVisible('phone-portrait', false, false) })).toBe(true);
  });

  it('手機直拿選章後：畫面不含大綱，目錄區塊頂端三個分頁仍在', () => {
    const out = renderWrite('phone-portrait');
    expect(out).not.toContain('data-testid="outline-pane"');
    expect(out).toContain('data-testid="tree-tab-search"');
  });

  it('記住分頁：讀寫 sessionStorage，沒有儲存空間時回到目錄', () => {
    const data = new Map<string, string>();
    const store = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    };
    expect(loadTreeTab(store, 'fog')).toBe('tree');
    saveTreeTab(store, 'fog', 'outline');
    expect(data.get(treeTabKey('fog'))).toBe('outline');
    expect(loadTreeTab(store, 'fog')).toBe('outline');
    expect(loadTreeTab(store, 'other')).toBe('tree');
    expect(loadTreeTab(null, 'fog')).toBe('tree');
    saveTreeTab(null, 'fog', 'outline');
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadTreeTab(broken, 'fog')).toBe('tree');
    expect(() => saveTreeTab(broken, 'fog', 'outline')).not.toThrow();
  });
});

describe('WO-148 原始碼層檢查', () => {
  const write = read('./WriteScreen.tsx');
  const pane = read('./OutlinePane.tsx');
  const css = read('../styles/global.css');
  const tabsCss = read('../components/BookSearchPanel.css');

  it('大綱只在分頁開啟時才掛載（效能防線：打字熱路徑與目錄分頁不算大綱）', () => {
    expect(write).toMatch(/const showOutline = shouldMountOutline\(\{ treeVisible, organizing: showOrganize, searchInLeft, tab: leftTab \}\);/);
    expect(write).toContain('const treeVisible = isTreeVisible(layoutMode, Boolean(chapterId), sidePanels.left);');
    expect(write).toContain('useBookSearch(project, chapterId, treeVisible)');
    expect(write).toMatch(/\{showOutline \? \(\s*<div className="scroll-pane outline-scroll"[\s\S]*?<OutlinePane/);
    expect(write.match(/<OutlinePane/g)).toHaveLength(1);
    expect(write).not.toContain('buildOutlineRows');
    expect(read('./EditorPane.tsx')).not.toMatch(/chapterOutline|OutlinePane/);
    expect(read('../state/sampleStore.tsx')).not.toContain('buildOutlineRows');
  });

  it('點標題走與目錄點章相同的開章路徑（remember 加導向）', () => {
    expect(write).toMatch(/function openFromOutline\(id: string\) \{\s*remember\(id\);\s*navigate\(`\/p\/\$\{book\.id\}\/write\/\$\{id\}`\);/);
    expect(write).toContain('onOpenNode={openFromOutline}');
    expect(write).toContain('onToggleVolume={(id) => actions.toggleNode(book.id, id)}');
    expect(write).toContain('actions.setSceneSummary(book.id, id, text)');
  });

  it('切到大綱前先交出正文還沒送出的字', () => {
    expect(write).toMatch(/flushLiveDraftNow\(\);\s*if \(searchInLeft\) search\.closeSearch\(\);\s*chooseLeftTab\('outline'\);/);
  });

  it('底部有「整理目錄」入口：切回目錄並進入既有整理模式，整理完回大綱', () => {
    expect(write).toMatch(/data-testid="outline-organize"/);
    expect(write).toMatch(/setOrganizeFromOutline\(true\);\s*chooseLeftTab\('tree', false\);\s*setOrganizing\(true\);/);
    expect(write).toMatch(/if \(organizeFromOutline\) \{\s*setOrganizeFromOutline\(false\);\s*chooseLeftTab\('outline'\);/);
  });

  it('大綱沒有拖曳邏輯，也沒有複製目錄樹的程式', () => {
    expect(pane).not.toMatch(/ChapterTree|GripIcon|onDragStart|pointerdown|moveNode|resolveDrop/i);
    expect(pane).not.toContain('navigate(');
  });

  it('摘要欄：離開欄位保存、離開大綱前保存、Enter 完成、有標籤、16px 避免 iPhone 放大', () => {
    expect(pane).toContain('onBlur={() => finish(true)}');
    expect(pane).toMatch(/離開大綱分頁[\s\S]*?saveRef\.current\(draftRef\.current\)/);
    expect(pane).toContain("event.key === 'Enter'");
    expect(pane).toContain('aria-label={outlineEditAria(title)}');
    expect(pane).toContain('visualViewport');
    expect(css).toMatch(/\.outline-input \{[^}]*font-size: max\(16px, calc\(16px \* var\(--ui-font-scale, 100\) \/ 100\)\);/);
  });

  it('樣式：只用主題變數，窄欄摘要最多兩行，章名可換兩行', () => {
    const block = css.slice(css.indexOf('WO-148：大綱'), css.indexOf('.outline-limit'));
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(block).toMatch(/\.outline-summary-text \{[^}]*-webkit-line-clamp: 2;/);
    expect(block).toMatch(/\.outline-title-text \{[^}]*-webkit-line-clamp: 2;/);
    expect(block).toMatch(/color: var\(--muted\)/);
  });

  it('樣式：上限提示不用警告色；縮排變數有正式定義、不帶寫死 fallback', () => {
    expect(css).toMatch(/\.outline-limit \{[^}]*color: var\(--muted\);/);
    expect(css).not.toMatch(/\.outline-limit \{[^}]*--warning/);
    expect(css).toMatch(/\.outline-row \{[^}]*--outline-depth: 0;/);
    expect(css).not.toMatch(/var\(--outline-depth,/);
    expect(css).toMatch(/calc\(12px \+ var\(--outline-depth\) \* var\(--tree-indent, 16px\)\)/);
  });

  it('窄版「搜尋」分頁在目錄區塊內開同一個搜尋；各版面原本的入口與窄版面板照舊', () => {
    const state = read('../components/BookSearchPanelState.ts');
    expect(write).toMatch(/chooseLeftTab\('search'\);\s*search\.openSearchInTree\(\);/);
    // 目錄區塊內用同一個搜尋面板；只有橫拿才加 compact（其他版面不受影響）
    expect(write).toContain('<BookSearchPanel search={search} variant="left" compact={layoutMode === \'phone-landscape\'} />');
    expect(write).toContain('search.side !== \'left\'');
    expect(state).toContain('openSearchInTree');
    expect(state).toMatch(/const side: SearchSide = inTree \? 'left' : nativeSide;/);
    expect(state).toContain("if (mode === 'phone-portrait') return 'page';");
    expect(state).toContain("return 'right';");
    // 由放大鏡、浮動鈕打開的仍走各版面原本的位置
    expect(state).toMatch(/const openSearch = \(\) => \{\s*setInTreeRaw\(false\);/);
    // 點結果進正文，交回各版面原本的搜尋位置
    expect(state).toMatch(/if \(inTree\) \{[\s\S]*?setInTreeRaw\(false\);[\s\S]*?setView\('editor'\)/);
    // 在目錄區塊內搜尋時不套用「右側面板讓位」的版面規則
    expect(write).toContain("'is-tree-searching search-left'");
  });

  it('離開稿子時記住「搜尋」並在第一次看得到目錄時還原；搜尋被自動收起後記憶改回目錄', () => {
    expect(write).toMatch(/if \(leftTab === 'search' && !search\.open\) search\.openSearchInTree\(\);/);
    expect(write).toContain('tabAfterSearchLeft(leftTab, searchWasInLeft.current, searchInLeft)');
    expect(write).not.toContain('searchWasOpen');
  });

  it('WO-148 返工2：浮出目錄只在真的換章時收起，重新掛載（前後章相同）不收', () => {
    // 重新掛載：上一個章代號就是目前的章
    expect(shouldCloseOverlayOnChapterChange('ch-1', 'ch-1', true)).toBe(false);
    expect(shouldCloseOverlayOnChapterChange(undefined, undefined, true)).toBe(false);
    // 真的換章或從沒選章變成選了章：照舊收起
    expect(shouldCloseOverlayOnChapterChange('ch-1', 'ch-2', true)).toBe(true);
    expect(shouldCloseOverlayOnChapterChange(undefined, 'ch-1', true)).toBe(true);
    // 沒有浮出、或沒有章，不動
    expect(shouldCloseOverlayOnChapterChange('ch-1', 'ch-2', false)).toBe(false);
    expect(shouldCloseOverlayOnChapterChange('ch-1', undefined, true)).toBe(false);
    expect(write).toContain('const previousChapterRef = useRef(chapterId);');
    expect(write).toContain("shouldCloseOverlayOnChapterChange(previous, chapterId, panelOverlay === 'left')");
    expect(write).not.toContain("if (chapterId && panelOverlay === 'left') closePanel('left');");
  });

  it('WO-148 返工2：記憶只在「搜尋真的顯示過又不顯示」時才改回目錄，重新掛載與還原中不改寫', () => {
    // 重新掛載、還原前：從沒顯示過，記住的搜尋不動
    expect(tabAfterSearchLeft('search', false, false)).toBe('search');
    // 還原後顯示中：不動
    expect(tabAfterSearchLeft('search', false, true)).toBe('search');
    expect(tabAfterSearchLeft('search', true, true)).toBe('search');
    // 點結果進正文、換成目錄／大綱、目錄被收起：顯示 → 不顯示，改回目錄
    expect(tabAfterSearchLeft('search', true, false)).toBe('tree');
    // 目前記的不是搜尋時不動（例如使用者已點了大綱）
    expect(tabAfterSearchLeft('outline', true, false)).toBe('outline');
    expect(tabAfterSearchLeft('tree', true, false)).toBe('tree');
  });

  it('WO-148 返工2：手機橫拿目錄內搜尋用既有的 compact 版面（整體可捲動、取代列黏在底部），只限橫拿', () => {
    expect(write).toContain('<BookSearchPanel search={search} variant="left" compact={layoutMode === \'phone-landscape\'} />');
    expect(tabsCss).toMatch(/\.book-search-panel\.is-compact \{\s*overflow-y: auto;/);
    expect(tabsCss).toMatch(/\.book-search-panel\.is-compact \.book-search-dock \{\s*position: sticky;\s*bottom: 0;/);
    expect(tabsCss).toMatch(/\.book-search-panel\.is-left\.is-compact \{\s*min-height: 0;\s*max-height: 100%;/);
    // 作用範圍只限 compact：其他版面不傳 compact，沒有任何非橫拿的規則被動到
    expect(tabsCss).not.toMatch(/\.book-search-panel\.is-left \{[^}]*overflow/);
    expect(write).not.toMatch(/variant="left" compact=\{(true|layoutMode !== )/);
  });

  it('四種版面都有三個分頁，既有寬版規則沒被動到', () => {
    expect(tabsCss).toMatch(/\.tree-search-tabs \{\s*display: flex;/);
    // WO-148 返工：「搜尋」分頁在四種版面都並列，不再藏起來
    expect(tabsCss).not.toContain('tree-search-tab-search');
    expect(write).not.toContain('tree-search-tab-search');
    expect(tabsCss).toMatch(/html\[data-layout="wide"\] \.tree-search-tabs \{\s*display: flex;/);
  });

  it('新增的產品檔沒有簡體字', () => {
    // 以跳脫碼寫出常見簡體字，避免這支測試檔本身含簡體字。
    const simplified = [
      0x8f6f, 0x8ba4, 0x89c6, 0x9891, 0x8fd9, 0x4e2a, 0x4eec, 0x8bf4, 0x65f6, 0x4e3a, 0x53d1, 0x4f1a, 0x70b9, 0x51fb,
      0x8bbe, 0x9009, 0x62e9, 0x7ec4, 0x7ec7, 0x7ea7, 0x7ed3, 0x6784, 0x5f55, 0x8f93, 0x8ba9, 0x8fd8, 0x6863, 0x89c8,
      0x5e94, 0x603b, 0x5173, 0x5f00, 0x5b9e, 0x6837, 0x7ecf, 0x8fc7, 0x65e0, 0x52a8, 0x9875, 0x590d, 0x5220, 0x5bfc,
    ].map((code) => String.fromCharCode(code));
    const files = [
      '../domain/chapterOutline.ts',
      '../copy/outlineCopy.ts',
      './OutlinePane.tsx',
      './treeTab.ts',
    ];
    for (const file of files) {
      const text = read(file);
      for (const ch of simplified) expect(text, `${file} 含簡體字 ${ch}`).not.toContain(ch);
    }
  });
});
