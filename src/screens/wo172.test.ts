import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { TREE_ADD_SCENE, TREE_ADD_SCENE_BELOW, TREE_NAME_NEW_SCENE } from '../copy/userFacing';
import { LayoutProvider } from '../layout';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { CardsScreen, type CardsScreenProps } from './CardsScreen';

describe('WO-172 卡片拖曳與幕右鍵新增一幕結構檢查', () => {
  const writeSource = readFileSync(new URL('./WriteScreen.tsx', import.meta.url), 'utf8');
  const cardsCss = readFileSync(new URL('./cardsScreen.css', import.meta.url), 'utf8');

  it('文案常數使用臺灣繁體中文', () => {
    expect(TREE_ADD_SCENE_BELOW).toBe('在下方新增一幕');
    expect(TREE_NAME_NEW_SCENE).toBe('幫新幕取名');
    expect(TREE_ADD_SCENE).toBe('在這章裡新增幕');
  });

  it('WriteScreen 在幕的完整與整理選單提供「在下方新增一幕」，並保留章的「在這章裡新增幕」', () => {
    expect(writeSource).toContain("menuNode.type === 'scene' && menu.kind !== 'short'");
    expect(writeSource).toContain('onClick={() => addSceneBelow(menuNode.id)}');
    expect(writeSource).toContain('{TREE_ADD_SCENE_BELOW}');
    expect(writeSource).toContain("menuNode.type === 'file'");
    expect(writeSource).toContain('onClick={() => addScene(menuNode.id)}');
    expect(writeSource).toContain('{TREE_ADD_SCENE}');
  });

  it('CardsScreen 清單列帶 data-card-id 且樣式使用主題變數', () => {
    const html = renderToStaticMarkup(
      createElement(
        SampleProvider,
        { initialState: demoFixtureState() },
        createElement(
          LayoutProvider,
          { initialMode: 'wide', initialWideColumns: 'both' },
          createElement(
            MemoryRouter,
            { initialEntries: ['/p/fog/cards'] },
            createElement(
              Routes,
              null,
              createElement(Route, {
                path: '/p/:projectId/cards',
                element: createElement(CardsScreen as React.ComponentType<CardsScreenProps>, {
                  initialCategoryId: 'character',
                }),
              }),
            ),
          ),
        ),
      ),
    );
    expect(html).toContain('data-testid="category-card-list"');
    expect(html).toContain('data-card-id=');
    expect(cardsCss).toContain('.card-item.is-drop-target');
    expect(cardsCss).toContain('var(--accent)');
    expect(cardsCss).toContain('var(--accent-soft)');
    expect(cardsCss).toContain('.card-item.is-dragging');
  });
});
