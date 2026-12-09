import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { WritingCardsDrawer } from '../components/WritingCardsDrawer';
import { ADD_SUBCARD_BUTTON, DELETE_CARD_BUTTON, DUPLICATE_CARD_BUTTON } from '../copy/cardEditCopy';
import type { FileCard } from '../db/projectFile';
import { LayoutProvider } from '../layout';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { CardsScreen, type CardsScreenProps } from './CardsScreen';
import { TimelineScreen, type TimelineScreenProps } from './TimelineScreen';
import { Workspace } from './Workspace';

// WO-161（九方 2026-12-09 核准）：「⋯」選單的「複製這張卡片」。

const BOOK_CARDS: FileCard[] = [
  {
    id: 'wo161-char',
    parent_id: null,
    category: 'character',
    title: '【範例】林夏',
    content: '【範例】旅館櫃檯的夜班',
    color: '#3C3F41',
    is_collapsed: 0,
    sort_order: 0,
  },
  {
    id: 'wo161-event',
    parent_id: null,
    category: 'timeline',
    title: '【範例】停電那一夜',
    content: '',
    color: '#3C3F41',
    is_collapsed: 0,
    sort_order: 0,
    timelineOrder: 0,
    chapterId: null,
  },
];

vi.mock('../state/sampleStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../state/sampleStore')>();
  return {
    ...actual,
    useProject: (projectId: string | undefined) =>
      projectId === 'wo161-book'
        ? { id: 'wo161-book', title: '【範例】霧港旅館', updatedLabel: '剛剛', bookGoal: 50000, nodes: [], cards: BOOK_CARDS }
        : actual.useProject(projectId),
  };
});

function renderCards(props: CardsScreenProps): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        { initialMode: 'phone-portrait', initialWideColumns: null },
        createElement(
          MemoryRouter,
          { initialEntries: ['/p/wo161-book/cards'] },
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

function renderTimeline(props: TimelineScreenProps): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        { initialMode: 'phone-portrait', initialWideColumns: null },
        createElement(
          MemoryRouter,
          { initialEntries: ['/p/wo161-book/cards/timeline'] },
          createElement(
            Routes,
            null,
            createElement(
              Route,
              { path: '/p/:projectId', element: createElement(Workspace) },
              createElement(Route, {
                path: 'cards/timeline',
                element: createElement<TimelineScreenProps>(TimelineScreen, props),
              }),
            ),
          ),
        ),
      ),
    ),
  );
}

/** 「⋯」選單裡三顆按鈕的位置：新增子卡片 < 複製這張卡片 < 刪除卡片。 */
function expectDuplicateBetweenSubcardAndDelete(html: string): void {
  const sheetAt = html.indexOf('data-testid="card-action-sheet"');
  expect(sheetAt).toBeGreaterThanOrEqual(0);
  const sheet = html.slice(sheetAt);
  const sub = sheet.indexOf('data-testid="card-menu-add-subcard-btn"');
  const dup = sheet.indexOf('data-testid="card-menu-duplicate-btn"');
  const del = sheet.indexOf('data-testid="card-menu-delete-btn"');
  expect(sub).toBeGreaterThanOrEqual(0);
  expect(dup).toBeGreaterThan(sub);
  expect(del).toBeGreaterThan(dup);
  expect(sheet.indexOf(ADD_SUBCARD_BUTTON)).toBeLessThan(sheet.indexOf(DUPLICATE_CARD_BUTTON));
  expect(sheet.indexOf(DUPLICATE_CARD_BUTTON)).toBeLessThan(sheet.indexOf(DELETE_CARD_BUTTON));
}

describe('WO-161 「⋯」選單的「複製這張卡片」', () => {
  it('按鈕文字是「複製這張卡片」', () => {
    expect(DUPLICATE_CARD_BUTTON).toBe('複製這張卡片');
  });

  it('9. 資料集：打開卡片的「⋯」有「複製這張卡片」，排在新增子卡片之後、刪除卡片之前', () => {
    const html = renderCards({
      initialCategoryId: 'character',
      initialCardId: 'wo161-char',
      initialShowCardMenu: true,
    });
    expect(html).toContain('data-testid="card-menu-duplicate-btn"');
    expect(html).toContain(`<span>${DUPLICATE_CARD_BUTTON}</span>`);
    expectDuplicateBetweenSubcardAndDelete(html);
  });

  it('10. 時間線頁：打開事件的「⋯」有「複製這張卡片」，排在新增子卡片之後、刪除卡片之前', () => {
    const html = renderTimeline({ initialCardId: 'wo161-event', initialShowCardMenu: true });
    expect(html).toContain('data-testid="card-menu-duplicate-btn"');
    expect(html).toContain(`<span>${DUPLICATE_CARD_BUTTON}</span>`);
    expectDuplicateBetweenSubcardAndDelete(html);
  });

  it('11. 寫作頁「看卡片」面板：打開卡片時畫面沒有「複製這張卡片」，元件也沒接這顆按鈕', () => {
    const html = renderToStaticMarkup(
      createElement(
        SampleProvider,
        { initialState: demoFixtureState() },
        createElement(
          LayoutProvider,
          { initialMode: 'phone-portrait', initialWideColumns: null },
          createElement(WritingCardsDrawer, {
            projectId: 'wo161-book',
            initialCategoryId: 'character',
            initialCardId: 'wo161-char',
            onClose: () => {},
          }),
        ),
      ),
    );
    // 確認真的打開了這張卡片，避免「沒渲染出來所以找不到」也算通過
    expect(html).toContain('【範例】旅館櫃檯的夜班');
    expect(html).not.toContain(DUPLICATE_CARD_BUTTON);
    expect(html).not.toContain('card-menu-duplicate-btn');

    // 面板的「⋯」選單要按了才出現，靜態畫面看不到，所以再核對元件原始碼沒有接這顆按鈕
    const drawerSource = readFileSync(new URL('../components/WritingCardsDrawer.tsx', import.meta.url), 'utf8');
    expect(drawerSource).not.toContain('DUPLICATE_CARD_BUTTON');
    expect(drawerSource).not.toContain('duplicateCard');
    expect(drawerSource).not.toContain('card-menu-duplicate-btn');
  });

  it('兩個畫面按下去都打開新卡片並停在預覽', () => {
    for (const file of ['./CardsScreen.tsx', './TimelineScreen.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      const start = source.indexOf('const handleDuplicateCard');
      expect(start, file).toBeGreaterThanOrEqual(0);
      const body = source.slice(start, source.indexOf('\n  };', start));
      expect(body, file).toContain('duplicateCard(rawProjectCards, cardId)');
      expect(body, file).toContain('actions.setCards(projectId, nextCards)');
      expect(body, file).toContain("setEditorMode('preview')");
      expect(body, file).not.toContain("setEditorMode('edit')");
      expect(body, file).toContain('setShowCardMenu(false)');
      expect(body, file).toMatch(/SELECT_CARD', cardId: newCardId|setSelectedCardId\(newCardId\)/);
    }
  });
});
