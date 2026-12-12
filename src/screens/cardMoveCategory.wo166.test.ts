import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { QuickIdeaMoveSheet } from '../components/QuickIdeaMoveSheet';
import { CARD_MOVE_SUBCARDS_NOTE } from '../copy/cardEditCopy';
import type { FileCard } from '../db/projectFile';
import { deleteCustomCategory } from '../domain/cardCategories';
import { moveCardToCategory } from '../domain/cardOps';
import { LayoutProvider } from '../layout';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { CardsScreen, type CardsScreenProps } from './CardsScreen';

// WO-166：每個分類的卡片都能從「⋯」改分類。

const CUSTOM = 'custom_5ce4e001';
const IDEA = 'custom_5ce4e002';
const ORDER = JSON.stringify(['summary', 'character', 'world', 'timeline', 'ai_chat', CUSTOM, IDEA]);
const META = JSON.stringify({ [CUSTOM]: '【範例】道具', [IDEA]: '靈感' });
const CATEGORIES = ['summary', 'character', 'world', 'timeline', CUSTOM, IDEA];

const card = (id: string, category: string, parent: string | null = null): FileCard => ({
  id,
  parent_id: parent,
  category,
  title: `【範例】${id}`,
  content: '',
  color: '#3C3F41',
  is_collapsed: 0,
  sort_order: 0,
});

const CARDS: FileCard[] = [
  ...CATEGORIES.map((category) => card(`card-${category}`, category)),
  card('child', 'character', 'card-character'),
];

vi.mock('../state/sampleStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../state/sampleStore')>();
  return {
    ...actual,
    useProject: (projectId: string | undefined) =>
      projectId === 'wo166-cards'
        ? {
            id: 'wo166-cards',
            title: '【範例】改分類',
            updatedLabel: '剛剛',
            bookGoal: 50000,
            nodes: [],
            cards: CARDS,
            categoryOrderRaw: ORDER,
            categoriesMetaRaw: META,
            expandedCategoriesRaw: null,
          }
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
          { initialEntries: ['/p/wo166-cards/cards'] },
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

describe('WO-166 改分類', () => {
  for (const category of CATEGORIES) {
    it(`${category}：「⋯」有「改分類」，排在複製之後、刪除之前`, () => {
      const html = renderCards({
        initialCategoryId: category,
        initialCardId: `card-${category}`,
        initialShowCardMenu: true,
      });
      const dup = html.indexOf('data-testid="card-menu-duplicate-btn"');
      const move = html.indexOf('data-testid="card-menu-move-btn"');
      const del = html.indexOf('data-testid="card-menu-delete-btn"');
      expect(dup).toBeGreaterThan(0);
      expect(move).toBeGreaterThan(dup);
      expect(del).toBeGreaterThan(move);
      expect(html).toContain('<span>改分類</span>');
    });
  }

  it('子卡片也有「改分類」', () => {
    const html = renderCards({ initialCategoryId: 'character', initialCardId: 'child', initialShowCardMenu: true });
    expect(html).toContain('data-testid="card-menu-move-btn"');
  });

  it('選目標畫面：有給說明才顯示那一行', () => {
    const base = { open: true, targets: [{ id: 'world', name: '世界觀' }], onPick: () => {}, onClose: () => {} };
    const withNote = renderToStaticMarkup(
      createElement(QuickIdeaMoveSheet, { ...base, note: CARD_MOVE_SUBCARDS_NOTE }),
    );
    expect(withNote).toContain('這張卡片和它底下的子卡片會一起搬過去。');
    const without = renderToStaticMarkup(createElement(QuickIdeaMoveSheet, base));
    expect(without).toContain('data-testid="quick-idea-move-sheet"');
    expect(without).not.toContain('quick-idea-move-note');
  });

  it('自訂分類有卡片刪不掉；把卡片改分類後就刪得掉', () => {
    const settings = { categoryOrder: ORDER, categoriesMeta: META };
    expect(deleteCustomCategory({ code: CUSTOM, ...settings, cards: CARDS }).deleted).toBe(false);
    const moved = moveCardToCategory(CARDS, `card-${CUSTOM}`, 'world');
    expect(moved.find((c) => c.id === `card-${CUSTOM}`)?.category).toBe('world');
    expect(deleteCustomCategory({ code: CUSTOM, ...settings, cards: moved }).deleted).toBe(true);
  });
});
