/**
 * WO-184：寫作頁目錄側欄寬度。只有寬版的常駐目錄可調；
 * 其他版面、收起、專注模式、浮在正文上時回傳 resizable=false，沿用原本樣式。
 */
import { useEffect, useState } from 'react';
import { useLayout } from '../layout';
import {
  clampTreeWidth,
  loadTreeWidth,
  maxTreeWidth,
  saveTreeWidth,
  TREE_WIDTH_DEFAULT,
  WIDE_CARD_EDITING_PANEL_OUTER,
} from '../layout/treeSidebarWidth';
import { WIDE_SIDE_PANEL_OUTER } from '../layout/widePanels';

export function useTreeSidebarWidth({ hasBody, cardEditing }: { hasBody: boolean; cardEditing: boolean }) {
  const { mode, sidePanels, focusMode, panelOverlay, bodyFontScale } = useLayout();
  const [preferred, setPreferred] = useState(loadTreeWidth);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 0 : window.innerWidth,
  );
  useEffect(() => {
    const update = () => setViewportWidth(window.innerWidth);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const resizable = mode === 'wide' && sidePanels.left && !focusMode && panelOverlay !== 'left';
  const rightPanelWidth =
    sidePanels.right && panelOverlay !== 'right'
      ? cardEditing
        ? WIDE_CARD_EDITING_PANEL_OUTER
        : WIDE_SIDE_PANEL_OUTER
      : 0;
  const max = maxTreeWidth({ viewportWidth, rightPanelWidth, scalePercent: bodyFontScale, hasBody });
  const width = clampTreeWidth(preferred, max);

  /** 拖曳中的寬度；放開前不寫進偏好。 */
  const [dragging, setDragging] = useState<number | null>(null);
  const shown = dragging == null ? width : clampTreeWidth(dragging, max);

  const remember = (next: number | null) => {
    setDragging(null);
    if (next == null) return;
    setPreferred(next);
    saveTreeWidth(next);
  };

  return {
    resizable,
    width: shown,
    handle: {
      width: shown,
      max,
      onResize: setDragging,
      onCommit: remember,
      onReset: () => remember(TREE_WIDTH_DEFAULT),
    },
  };
}
