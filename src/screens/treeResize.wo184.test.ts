import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { LayoutProvider, type LayoutMode } from '../layout';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { WriteScreen } from './WriteScreen';

function render(mode: LayoutMode, options: { left?: boolean; focus?: boolean } = {}) {
  const state = demoFixtureState();
  const projectId = state.projects[0].id;
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: state },
      createElement(
        LayoutProvider,
        {
          initialMode: mode,
          initialPanels: { left: options.left ?? true, right: false },
          initialFocusMode: options.focus ?? false,
        },
        createElement(
          MemoryRouter,
          { initialEntries: [`/p/${projectId}/write`] },
          createElement(Routes, null, createElement(Route, { path: '/p/:projectId/write', element: createElement(WriteScreen) })),
        ),
      ),
    ),
  );
}

describe('WO-184 拖曳邊線只在寬版常駐目錄出現', () => {
  it('寬版目錄打開時有邊線與說明', () => {
    const html = render('wide');
    expect(html).toContain('data-testid="tree-resize-handle"');
    expect(html).toContain('左右拖曳調整目錄寬度，雙擊恢復預設');
    expect(html).toContain('--tree-pane-width');
  });

  it.each(['phone-portrait', 'phone-landscape', 'medium'] as const)('%s 沒有邊線，也不套自訂寬度', (mode) => {
    const html = render(mode);
    expect(html).toContain('data-testid="chapter-tree"');
    expect(html).not.toContain('tree-resize-handle');
    expect(html).not.toContain('--tree-pane-width');
  });

  it('寬版目錄收起或專注模式時沒有邊線', () => {
    for (const html of [render('wide', { left: false }), render('wide', { focus: true })]) {
      expect(html).toContain('data-testid="chapter-tree"');
      expect(html).not.toContain('tree-resize-handle');
      expect(html).not.toContain('--tree-pane-width');
    }
  });
});
