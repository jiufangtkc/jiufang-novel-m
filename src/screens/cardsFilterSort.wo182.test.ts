import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  CARDS_COLLAPSE_ALL_BUTTON,
  CARDS_EXPAND_ALL_BUTTON,
  CARDS_SEARCH_CLEAR_BUTTON,
  cardsSearchCountLabel,
  cardsSearchEmptyHint,
  CARDS_SEARCH_PLACEHOLDER,
  CARDS_SORT_DEFAULT_LABEL,
  CARDS_SORT_DRAG_DISABLED_HINT,
  CARDS_SORT_NAME_LABEL,
  CARDS_SORT_RECENT_LABEL,
} from '../copy/cardListCopy';
import { LayoutProvider, type LayoutMode, type WideColumns } from '../layout';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { CardsScreen, type CardsScreenProps } from './CardsScreen';

vi.mock('../state/sampleStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../state/sampleStore')>();
  return {
    ...actual,
    useProject: (projectId: string | undefined) => {
      if (projectId === 'empty-cards-book') {
        return {
          id: 'empty-cards-book',
          title: '空白測試書',
          updatedLabel: '剛剛',
          bookGoal: 50000,
          cards: [],
          categoryOrderRaw: '["summary","character","world","timeline","ai_chat"]',
          expandedCategoriesRaw: null,
          categoriesMetaRaw: '{}',
          nodes: [],
        };
      }
      return actual.useProject(projectId);
    },
  };
});

const SHEN_ID = '20000000-0000-4000-8000-000000000001'; // 【範例】沈雨晴
const WATCH_ID = '20000000-0000-4000-8000-000000000002'; // 【範例】隨身舊懷錶
const PHOTO_ID = '20000000-0000-4000-8000-000000000003'; // 【範例】懷錶夾層的黑白照片
const LU_ID = '20000000-0000-4000-8000-000000000004'; // 【範例】陸明遠
const CHEN_ID = '20000000-0000-4000-8000-000000000005'; // 【範例】陳國輝

function renderCards(
  mode: LayoutMode,
  props: CardsScreenProps,
  wideColumns: WideColumns | null = null,
  projectId = 'fog',
): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        { initialMode: mode, initialWideColumns: wideColumns },
        createElement(
          MemoryRouter,
          { initialEntries: [`/p/${projectId}/cards`] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: '/p/:projectId/cards',
              element: createElement<CardsScreenProps>(CardsScreen, props),
            }),
          ),
        ),
      ),
    ),
  );
}

describe('WO-182：資料集卡片快速篩選、排序與全部展開／收合畫面驗證', () => {
  const layouts: ReadonlyArray<readonly [LayoutMode, WideColumns | null]> = [
    ['phone-portrait', null],
    ['phone-landscape', null],
    ['medium', null],
    ['wide', 'both'],
  ];

  it('四種版面皆顯示搜尋框、排序切換鈕，且有子卡片分類顯示「全部收合／全部展開」按鈕', () => {
    for (const [mode, wideColumns] of layouts) {
      const html = renderCards(mode, { initialCategoryId: 'character' }, wideColumns);
      expect(html, mode).toContain('data-testid="cards-list-toolbar"');
      expect(html, mode).toContain('data-testid="cards-search-input"');
      expect(html, mode).toContain(CARDS_SEARCH_PLACEHOLDER);
      expect(html, mode).toContain('data-testid="cards-sort-default"');
      expect(html, mode).toContain('data-testid="cards-sort-recent"');
      expect(html, mode).toContain('data-testid="cards-sort-name"');
      expect(html, mode).toContain(CARDS_SORT_DEFAULT_LABEL);
      expect(html, mode).toContain(CARDS_SORT_RECENT_LABEL);
      expect(html, mode).toContain(CARDS_SORT_NAME_LABEL);
      expect(html, mode).toContain('data-testid="cards-toggle-expand-all-btn"');
      expect(html, mode).toContain(CARDS_COLLAPSE_ALL_BUTTON);
      expect(html, mode).not.toContain('data-testid="cards-sort-drag-hint"');
      expect(html, mode).not.toMatch(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?<button\b/i);
    }
  });

  it('所有父卡片皆已收合時按鈕顯示「全部展開」；無子卡片分類與空分類不顯示該鈕', () => {
    const collapsedHtml = renderCards('phone-portrait', {
      initialCategoryId: 'character',
      initialCollapsedIds: [SHEN_ID, WATCH_ID],
    });
    expect(collapsedHtml).toContain('data-bulk-action="expand-all"');
    expect(collapsedHtml).toContain(CARDS_EXPAND_ALL_BUTTON);
    expect(collapsedHtml).not.toContain(WATCH_ID);

    const noSubcardsHtml = renderCards('phone-portrait', { initialCategoryId: 'summary' });
    expect(noSubcardsHtml).toContain('data-testid="cards-list-toolbar"');
    expect(noSubcardsHtml).not.toContain('data-testid="cards-toggle-expand-all-btn"');

    const emptyHtml = renderCards(
      'phone-portrait',
      { initialCategoryId: 'character' },
      null,
      'empty-cards-book',
    );
    expect(emptyHtml).not.toContain('data-testid="cards-list-toolbar"');
    expect(emptyHtml).toContain('data-testid="category-cards-empty"');
  });

  it('搜尋子卡片時自動展開顯示父層與子層，並顯示清除按鈕與符合數量；查無結果時顯示友善提示', () => {
    const hitSubHtml = renderCards('wide', {
      initialCategoryId: 'character',
      initialCollapsedIds: [SHEN_ID, WATCH_ID],
      initialSearchQuery: '黑白照片',
    }, 'both');
    expect(hitSubHtml).toContain('data-testid="cards-search-clear-btn"');
    expect(hitSubHtml).toContain('data-testid="cards-search-count"');
    expect(hitSubHtml).toContain(cardsSearchCountLabel(1));
    expect(hitSubHtml).toContain(`data-card-id="${SHEN_ID}"`);
    expect(hitSubHtml).toContain(`data-card-id="${WATCH_ID}"`);
    expect(hitSubHtml).toContain(`data-card-id="${PHOTO_ID}"`);
    expect(hitSubHtml).not.toContain(`data-card-id="${LU_ID}"`);

    const emptySearchHtml = renderCards('wide', {
      initialCategoryId: 'character',
      initialSearchQuery: '查無此角色999',
    }, 'both');
    expect(emptySearchHtml).toContain('data-testid="cards-search-empty"');
    expect(emptySearchHtml).toContain(cardsSearchEmptyHint('查無此角色999'));
    expect(emptySearchHtml).toContain('data-testid="cards-search-empty-clear-btn"');
    expect(emptySearchHtml).toContain(CARDS_SEARCH_CLEAR_BUTTON);
    expect(emptySearchHtml).not.toContain('data-testid="category-card-list"');
  });

  it('切換至「最近修改」與「名稱順序」時重新排列同層卡片，並顯示拖曳僅限預設順序提示', () => {
    const recentHtml = renderCards('wide', {
      initialCategoryId: 'character',
      initialSortMode: 'recent',
      initialCardModifiedAt: {
        [CHEN_ID]: 9000,
        [LU_ID]: 5000,
        [SHEN_ID]: 1000,
    },
    }, 'both');
    expect(recentHtml).toContain('data-testid="cards-sort-drag-hint"');
    expect(recentHtml).toContain(CARDS_SORT_DRAG_DISABLED_HINT);
    expect(recentHtml.indexOf(`data-card-id="${CHEN_ID}"`)).toBeLessThan(
      recentHtml.indexOf(`data-card-id="${LU_ID}"`),
    );
    expect(recentHtml.indexOf(`data-card-id="${LU_ID}"`)).toBeLessThan(
      recentHtml.indexOf(`data-card-id="${SHEN_ID}"`),
    );

    const nameHtml = renderCards('wide', {
      initialCategoryId: 'character',
      initialSortMode: 'name',
    }, 'both');
    expect(nameHtml).toContain('data-testid="cards-sort-drag-hint"');
    expect(nameHtml).toContain('data-testid="cards-sort-name"');
    expect(nameHtml).toContain('aria-pressed="true"');
  });

  it('CardsScreen 在非預設排序模式下停用手動拖曳，避免破壞既有拖曳整理體驗', () => {
    const source = readFileSync(new URL('./CardsScreen.tsx', import.meta.url), 'utf8');
    expect(source).toContain("if (cardSortMode !== 'default') return;");
    expect(source).toContain("if (cardSortMode !== 'default') {\n      dragCleanupRef.current?.();\n    }");
  });
});
