import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  APPEARANCE_ROW_ORDER,
  INPUT_MODE_DESCRIPTION,
  UI_FONT_SCALE_DESCRIPTION,
  UI_FONT_SCALE_TITLE,
} from '../copy/appearanceCopy';
import { bodyPreviewFontPx } from './bodyFontScale';
import { LayoutProvider, useLayout } from './layoutContext';
import type { LayoutMode, PointerMode } from './layoutMode';
import { wideChars } from './widePanels';
import {
  UI_FONT_SCALE_DEFAULT,
  UI_FONT_SCALE_STEPS,
  UI_FONT_SCALE_STORAGE_KEY,
  applyUiFontScale,
  commitUiFontScale,
  parseUiFontScale,
  readUiFontPercent,
  readUiFontScale,
  stepUiFontScale,
  uiFontScaleAfterArrow,
  uiFontScaleAria,
  uiFontScaleLabel,
} from './uiFontScale';
import { SettingsScreen } from '../screens/SettingsScreen';
import { SampleProvider } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
  };
}

function renderSettings(opts: {
  pointer?: PointerMode;
  mode?: LayoutMode;
  bodyScale?: number;
  uiScale?: number;
}): string {
  return renderToStaticMarkup(
    createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      createElement(
        LayoutProvider,
        {
          initialMode: opts.mode ?? 'phone-portrait',
          initialPointer: opts.pointer ?? 'touch',
          initialDeviceKind: opts.pointer === 'mouse' ? 'computer' : 'phone',
          initialBodyFontScale: opts.bodyScale ?? 100,
          initialUiFontScale: opts.uiScale ?? 100,
        },
        createElement(
          MemoryRouter,
          { initialEntries: ['/p/fog/settings'] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: '/p/:projectId/settings',
              element: createElement(SettingsScreen),
            }),
          ),
        ),
      ),
    ),
  );
}

describe('WO-183：介面字級檔位、本機儲存與獨立性', () => {
  it('九個檔位，預設 100，與預留鍵完全一致', () => {
    expect(UI_FONT_SCALE_STORAGE_KEY).toBe('jiufang-novel-m.ui-font-scale.v1');
    expect(UI_FONT_SCALE_STEPS).toEqual([90, 100, 110, 120, 130, 140, 150, 175, 200]);
    expect(UI_FONT_SCALE_DEFAULT).toBe(100);
  });

  it('按鈕一下跳一檔，90 不能再小，200 不能再大', () => {
    expect(stepUiFontScale(100, 1)).toBe(110);
    expect(stepUiFontScale(100, -1)).toBe(90);
    expect(stepUiFontScale(150, 1)).toBe(175);
    expect(stepUiFontScale(175, -1)).toBe(150);
    expect(stepUiFontScale(175, 1)).toBe(200);
    expect(stepUiFontScale(90, -1)).toBe(90);
    expect(stepUiFontScale(200, 1)).toBe(200);
    expect(stepUiFontScale(115, 1)).toBe(110);
  });

  it('方向鍵上與右加一檔，下與左減一檔，到頭與其他鍵不動', () => {
    expect(uiFontScaleAfterArrow(120, 'ArrowUp')).toBe(130);
    expect(uiFontScaleAfterArrow(120, 'ArrowRight')).toBe(130);
    expect(uiFontScaleAfterArrow(120, 'ArrowDown')).toBe(110);
    expect(uiFontScaleAfterArrow(120, 'ArrowLeft')).toBe(110);
    expect(uiFontScaleAfterArrow(90, 'ArrowDown')).toBeNull();
    expect(uiFontScaleAfterArrow(200, 'ArrowUp')).toBeNull();
    expect(uiFontScaleAfterArrow(100, 'Enter')).toBeNull();
    expect(uiFontScaleAfterArrow(100, 'Tab')).toBeNull();
  });

  it('沒存過或無效值回到 100，只寫自己的鍵，不動正文字級鍵', () => {
    const store = memoryStore({ 'jiufang-novel-m.body-font-scale.v1': '150' });
    expect(readUiFontScale(store)).toBe(100);
    expect(parseUiFontScale(null)).toBeNull();
    expect(parseUiFontScale('80')).toBeNull();
    expect(parseUiFontScale('120%')).toBeNull();
    expect(parseUiFontScale('120.0')).toBeNull();
    expect(parseUiFontScale(' 175 ')).toBe(175);

    commitUiFontScale(store, 130);
    expect(store.data[UI_FONT_SCALE_STORAGE_KEY]).toBe('130');
    expect(store.data['jiufang-novel-m.body-font-scale.v1']).toBe('150');
    expect(readUiFontScale(store)).toBe(130);

    commitUiFontScale(store, 80);
    expect(store.data[UI_FONT_SCALE_STORAGE_KEY]).toBe('130');
    expect(Object.keys(store.data).sort()).toEqual([
      'jiufang-novel-m.body-font-scale.v1',
      UI_FONT_SCALE_STORAGE_KEY,
    ]);
  });

  it('uiFontScale.ts 不碰正文字級鍵、.db 欄位或存檔程式', () => {
    const source = readFileSync(new URL('./uiFontScale.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('body-font-scale');
    expect(source).not.toContain('editor_font_size');
    expect(source).not.toContain('projectFile');
  });
});

describe('WO-183：介面字級顯示文字、朗讀與 CSS 變數', () => {
  it('畫面上 100% 寫標準，其餘只寫百分比', () => {
    expect(uiFontScaleLabel(90)).toBe('90%');
    expect(uiFontScaleLabel(100)).toBe('100%（標準）');
    expect(uiFontScaleLabel(120)).toBe('120%');
    expect(uiFontScaleLabel(175)).toBe('175%');
    expect(uiFontScaleLabel(200)).toBe('200%');
  });

  it('朗讀念出每一檔，清楚說是介面字級', () => {
    expect(readUiFontPercent(90)).toBe('百分之九十');
    expect(readUiFontPercent(100)).toBe('百分之一百');
    expect(readUiFontPercent(110)).toBe('百分之一百一十');
    expect(readUiFontPercent(120)).toBe('百分之一百二十');
    expect(readUiFontPercent(130)).toBe('百分之一百三十');
    expect(readUiFontPercent(140)).toBe('百分之一百四十');
    expect(readUiFontPercent(150)).toBe('百分之一百五十');
    expect(readUiFontPercent(175)).toBe('百分之一百七十五');
    expect(readUiFontPercent(200)).toBe('百分之二百');
    expect(uiFontScaleAria(100)).toBe('介面字級，目前是百分之一百，標準大小，上下滑動可以調整');
    expect(uiFontScaleAria(120)).toBe('介面字級，目前是百分之一百二十，上下滑動可以調整');
    expect(uiFontScaleAria(90)).toBe('介面字級，目前是百分之九十，上下滑動可以調整');
    expect(uiFontScaleAria(200)).toBe('介面字級，目前是百分之二百，上下滑動可以調整');
  });

  it('applyUiFontScale 只寫 --ui-font-scale，不動 --body-font-scale', () => {
    const props = new Map<string, string>();
    vi.stubGlobal('document', {
      documentElement: {
        style: {
          setProperty(name: string, value: string) {
            props.set(name, value);
          },
        },
      },
    });
    try {
      applyUiFontScale(140);
      expect(props.get('--ui-font-scale')).toBe('140');
      expect(props.has('--body-font-scale')).toBe(false);

      applyUiFontScale(999);
      expect(props.get('--ui-font-scale')).toBe('100');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('WO-183：設定頁介面字級列與 CSS 隔離', () => {
  it('外觀組順序與介面字級列結構、預設值、朗讀、邊界 disabled 正確', () => {
    expect(APPEARANCE_ROW_ORDER).toEqual(['theme', 'body-font-scale', 'ui-font-scale', 'input-mode']);
    expect(UI_FONT_SCALE_TITLE).toBe('介面字級');
    expect(UI_FONT_SCALE_DESCRIPTION).toBe('調整選單、按鈕和提示上的字有多大。只會套用在這個裝置。');
    expect(INPUT_MODE_DESCRIPTION).toBe(
      '依你操作的方式調整列和按鈕的間距。要調字的大小，請用上面的「正文字級」和「介面字級」。只會套用在這個裝置。',
    );

    const at100 = renderSettings({ uiScale: 100 });
    expect(at100).toContain('data-testid="ui-font-setting"');
    expect(at100).toContain(UI_FONT_SCALE_DESCRIPTION);
    expect(at100).toContain(`aria-label="${uiFontScaleAria(100)}"`);
    expect(at100).toContain('data-testid="ui-font-value" aria-hidden="true">100%（標準）<');
    expect(at100).toMatch(/<div[^>]*role="slider"[^>]*data-testid="ui-font-slider"[^>]*aria-valuemin="90"[^>]*aria-valuemax="200"[^>]*aria-valuenow="100"/);
    expect(at100).not.toMatch(/data-testid="ui-font-decrease"[^>]*disabled/);
    expect(at100).not.toMatch(/data-testid="ui-font-increase"[^>]*disabled/);

    const at90 = renderSettings({ uiScale: 90 });
    expect(at90).toMatch(/<button[^>]*data-testid="ui-font-decrease"[^>]*disabled[^>]*>/);
    expect(at90).not.toMatch(/<button[^>]*data-testid="ui-font-increase"[^>]*disabled[^>]*>/);

    const at200 = renderSettings({ uiScale: 200 });
    expect(at200).toMatch(/<button[^>]*data-testid="ui-font-increase"[^>]*disabled[^>]*>/);
    expect(at200).not.toMatch(/<button[^>]*data-testid="ui-font-decrease"[^>]*disabled[^>]*>/);
  });

  it('正文字級與介面字級互不影響（SSR 預覽與數值）', () => {
    const ui200Body100 = renderSettings({ uiScale: 200, bodyScale: 100, mode: 'phone-portrait' });
    expect(ui200Body100).toContain('data-testid="ui-font-value" aria-hidden="true">200%<');
    expect(ui200Body100).toContain('data-testid="body-font-value" aria-hidden="true">100%（標準）<');
    expect(ui200Body100).toContain(`font-size:${bodyPreviewFontPx('phone-portrait', 100)}px`);

    const ui90Body150 = renderSettings({ uiScale: 90, bodyScale: 150, mode: 'phone-portrait' });
    expect(ui90Body150).toContain('data-testid="ui-font-value" aria-hidden="true">90%<');
    expect(ui90Body150).toContain('data-testid="body-font-value" aria-hidden="true">150%<');
    expect(ui90Body150).toContain(`font-size:${bodyPreviewFontPx('phone-portrait', 150)}px`);
  });

  it('CSS 套用 --ui-font-scale 至介面元件與根字級，且正文編輯區只吃 --body-font-scale', () => {
    const css = readFileSync(new URL('../styles/global.css', import.meta.url), 'utf8');
    expect(css).toMatch(/:root\s*\{[^}]*--ui-font-scale:\s*100;/);
    expect(css).toMatch(/html\s*\{[^}]*font-size:\s*calc\(16px \* var\(--ui-font-scale, 100\) \/ 100\)/);
    expect(css).toMatch(/body\s*\{[^}]*font-size:\s*calc\(14px \* var\(--ui-font-scale, 100\) \/ 100\)/);
    expect(css).toMatch(/\.button\s*\{[^}]*font-size:\s*calc\(16px \* var\(--ui-font-scale, 100\) \/ 100\)/);
    expect(css).toMatch(/\.bottom-nav a, \.nav-rail a\s*\{[^}]*font-size:\s*calc\(12px \* var\(--ui-font-scale, 100\) \/ 100\)/);
    expect(css).toMatch(/\.folder-name\s*\{[^}]*font-size:\s*calc\(15px \* var\(--ui-font-scale, 100\) \/ 100\)/);
    expect(css).toMatch(/\.node-name\s*\{[^}]*font-size:\s*calc\(14px \* var\(--ui-font-scale, 100\) \/ 100\)/);

    const editorRules = [...css.matchAll(/html\[data-layout="[^"]+"\] \.editor-input\s*\{([^}]*)\}/g)];
    expect(editorRules.length).toBe(4);
    for (const match of editorRules) {
      expect(match[1]).toContain('--body-font-scale');
      expect(match[1]).not.toContain('--ui-font-scale');
    }
    expect(css).not.toMatch(/\.cards-manuscript-preview\s*\{[^}]*--ui-font-scale/);
  });

  it('全倉 CSS（不含字型）除正文預覽外沒有未縮放的 px font-size，且非 font-size 屬性未使用 rem', () => {
    const srcDir = new URL('../', import.meta.url).pathname;
    const cssFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'fonts') continue;
          walk(full);
        } else if (entry.name.endsWith('.css')) {
          cssFiles.push(full);
        }
      }
    };
    walk(srcDir);
    expect(cssFiles.length).toBeGreaterThanOrEqual(30);

    const rawPxFontSizes: string[] = [];
    const nonFontRemDecls: string[] = [];

    for (const file of cssFiles) {
      const rel = relative(srcDir, file).replace(/\\/g, '/');
      const stripped = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const sel = match[1]!.trim().replace(/\s+/g, ' ');
        const body = match[2]!;
        for (const decl of body.split(';')) {
          const idx = decl.indexOf(':');
          if (idx < 0) continue;
          const prop = decl.slice(0, idx).trim().toLowerCase();
          const val = decl.slice(idx + 1).trim();
          if (prop === 'font-size' && /^\d+(\.\d+)?px/.test(val)) {
            rawPxFontSizes.push(`${rel} :: ${sel} => ${val}`);
          }
          if (prop !== 'font-size' && /\drem\b/.test(val)) {
            nonFontRemDecls.push(`${rel} :: ${sel} => ${prop}: ${val}`);
          }
        }
      }
    }

    expect(rawPxFontSizes).toEqual([
      'styles/global.css :: html[data-layout="phone-landscape"] .cards-manuscript-preview => 18px !important',
    ]);
    expect(nonFontRemDecls).toEqual([]);
  });

  it('寬版下介面字級 200% 不影響正文字級與正文欄寬字數，且滑鼠緊湊目錄與觸控目標規則保留', () => {
    function Probe() {
      const layout = useLayout();
      return createElement('div', {
        'data-body-scale': String(layout.bodyFontScale),
        'data-ui-scale': String(layout.uiFontScale),
        'data-wide-chars': String(wideChars(1440, layout.bodyFontScale)),
      });
    }

    const html = renderToStaticMarkup(
      createElement(
        LayoutProvider,
        {
          initialMode: 'wide',
          initialPointer: 'mouse',
          initialViewportWidth: 1440,
          initialBodyFontScale: 100,
          initialUiFontScale: 200,
        },
        createElement(Probe),
      ),
    );
    expect(html).toContain('data-body-scale="100"');
    expect(html).toContain('data-ui-scale="200"');
    expect(html).toContain('data-wide-chars="40"');

    const css = readFileSync(new URL('../styles/global.css', import.meta.url), 'utf8');
    expect(css).toContain('min-height: max(28px, 1.6em);');
    expect(css).toMatch(/\.body-font-step\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
  });

  it('全形標點列在介面字級放大時依內容加寬，100% 維持原本鍵寬與橫向捲動', () => {
    const css = readFileSync(new URL('../components/symbolBar.css', import.meta.url), 'utf8');
    const rule = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
      expect(match, `找不到規則 ${selector}`).not.toBeNull();
      return match![1]!;
    };

    const keyRule = rule('.symbol-key');
    expect(keyRule).toContain('min-width: var(--sb-key);');
    expect(keyRule).toContain('min-height: var(--sb-key);');
    expect(keyRule).not.toMatch(/(?<![-\w])width:\s*var\(--sb-key\);/);
    expect(keyRule).not.toMatch(/(?<![-\w])height:\s*var\(--sb-key\);/);
    expect(keyRule).toContain('padding: 0 max(0px, calc((var(--ui-font-scale, 100) - 100) * 0.06px));');

    const longRule = rule('.symbol-key.is-long');
    expect(longRule).toContain('min-width: var(--sb-long);');
    expect(longRule).not.toMatch(/(?<![-\w])width:\s*var\(--sb-long\);/);

    const collapseRule = rule('.symbol-bar-collapse');
    expect(collapseRule).toContain('min-height: var(--sb-key);');
    expect(collapseRule).not.toMatch(/(?<![-\w])height:\s*var\(--sb-key\);/);
    expect(collapseRule).toContain('white-space: nowrap;');

    expect(css).toContain('html[data-pointer="touch"] .symbol-bar { --sb-key: 44px; --sb-long: 60px; }');
    expect(css).toMatch(/html\[data-layout="phone-landscape"\] \.symbol-bar,\s*html\.landscape-writing \.symbol-bar\s*\{[^}]*--sb-key:\s*36px;[^}]*--sb-long:\s*52px;/);
    expect(rule('.symbol-bar-scroll')).toContain('overflow-x: auto;');
    expect(rule('.symbol-bar-track')).toContain('width: max-content;');
  });
});
