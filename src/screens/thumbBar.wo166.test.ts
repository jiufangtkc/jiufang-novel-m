import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { LayoutProvider } from '../layout';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { EditorPane } from './EditorPane';

// WO-166：手機直拿底列的上一章、下一章。

const chapter = (id: string): ChapterNode => ({
  id,
  type: 'file',
  title: `【範例】${id}`,
  content: '【範例】正文',
  progress: 'Draft',
  expanded: true,
});

const BOOKS: Record<string, ChapterNode[]> = {
  'wo166-long': [chapter('c1'), chapter('c2'), chapter('c3')],
  'wo166-single': [chapter('only')],
};

vi.mock('../state/sampleStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../state/sampleStore')>();
  return {
    ...actual,
    useProject: (projectId: string | undefined) =>
      projectId && BOOKS[projectId]
        ? { id: projectId, title: '【範例】底列', updatedLabel: '剛剛', bookGoal: 50000, nodes: BOOKS[projectId], cards: [] }
        : actual.useProject(projectId),
  };
});

function render(projectId: string, chapterId: string): string {
  const node = BOOKS[projectId]!.find((n) => n.id === chapterId)!;
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        { initialMode: 'phone-portrait', initialWideColumns: null },
        createElement(
          MemoryRouter,
          { initialEntries: [`/p/${projectId}/write/${chapterId}`] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: '/p/:projectId/write/:chapterId',
              element: createElement(EditorPane, { projectId, chapter: node }),
            }),
          ),
        ),
      ),
    ),
  );
}

const thumbOf = (html: string) => html.slice(html.indexOf('data-testid="thumb-bar"'));

function buttonTag(html: string, testId: string): string {
  const tag = html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`))?.[0];
  expect(tag, testId).toBeTruthy();
  return tag!;
}

describe('WO-166 直拿底列', () => {
  it('五格順序：上一章、目錄、看卡片、專注模式、下一章', () => {
    const thumb = thumbOf(render('wo166-long', 'c2'));
    const order = [
      'thumb-prev-button',
      'thumb-tree-button',
      'thumb-cards-button',
      'thumb-focus-button',
      'thumb-next-button',
    ].map((id) => thumb.indexOf(`data-testid="${id}"`));
    expect(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1]!))).toBe(true);
  });

  it('朗讀文字是「上一章」「下一章」，箭頭只當圖示', () => {
    const html = render('wo166-long', 'c2');
    expect(buttonTag(html, 'thumb-prev-button')).toContain('aria-label="上一章"');
    expect(buttonTag(html, 'thumb-next-button')).toContain('aria-label="下一章"');
    expect(html).toContain('<span class="thumb-arrow" aria-hidden="true">‹</span>');
    expect(html).toContain('<span class="thumb-arrow" aria-hidden="true">›</span>');
  });

  it('中間章兩顆都能按；第一章上一章灰、最後一章下一章灰', () => {
    const middle = render('wo166-long', 'c2');
    expect(buttonTag(middle, 'thumb-prev-button')).not.toContain('disabled');
    expect(buttonTag(middle, 'thumb-next-button')).not.toContain('disabled');
    const first = render('wo166-long', 'c1');
    expect(buttonTag(first, 'thumb-prev-button')).toContain('disabled=""');
    expect(buttonTag(first, 'thumb-next-button')).not.toContain('disabled');
    const last = render('wo166-long', 'c3');
    expect(buttonTag(last, 'thumb-prev-button')).not.toContain('disabled');
    expect(buttonTag(last, 'thumb-next-button')).toContain('disabled=""');
  });

  it('只有一個可寫的章：不放箭頭，維持三格', () => {
    const html = render('wo166-single', 'only');
    expect(html).toContain('data-testid="thumb-focus-button"');
    expect(html).not.toContain('thumb-prev-button');
    expect(html).not.toContain('thumb-next-button');
    expect(html).not.toContain('has-chapter-nav');
  });

  it('換章和橫放的跳章按鈕走同一支 go', () => {
    const source = readFileSync(new URL('./EditorPane.tsx', import.meta.url), 'utf8');
    expect(source.match(/onClick=\{\(\) => go\(prevId\)\}/g)).toHaveLength(2);
    expect(source.match(/onClick=\{\(\) => go\(nextId\)\}/g)).toHaveLength(2);
  });
});
