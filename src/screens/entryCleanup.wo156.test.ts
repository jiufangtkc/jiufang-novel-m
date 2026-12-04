import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SymbolBar } from '../components/SymbolBar';
import * as versionCopy from '../copy/manuscriptVersionCopy';
import * as copy from '../copy/userFacing';
import { ABOUT_VERSION_TITLE } from '../copy/aboutCopy';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
/** 取出某個選擇器開頭的整段規則內容（到第一個 }）。 */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(selector);
  expect(start, `找不到規則：${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
}

describe('WO-156 A：標點列最右端「看卡片」', () => {
  const html = renderToStaticMarkup(
    React.createElement(SymbolBar, {
      textareaRef: { current: null },
      onInsert: () => undefined,
      onCollapse: () => undefined,
      onViewCards: () => undefined,
      onViewCardsPointerDown: () => undefined,
      showTitles: false,
    }),
  );

  it('「看卡片」鈕在捲動區之後（固定在最右端，不隨符號捲走），名稱與頁首同一個字串', () => {
    const scrollEnd = html.lastIndexOf('symbol-bar-scroll');
    const cardsAt = html.indexOf('data-testid="symbol-bar-cards"');
    expect(cardsAt).toBeGreaterThan(scrollEnd);
    expect(html).toContain(`aria-label="${copy.VIEW_CARDS_BUTTON}"`);
    expect(copy.VIEW_CARDS_BUTTON).toBe('看卡片');
    expect(html.slice(cardsAt)).not.toContain('data-symbol-id');
  });

  it('EditorPane 把頁首那顆同樣的開啟與不搶焦點處理接過來', () => {
    const src = read('./EditorPane.tsx');
    expect(src).toContain('onViewCards={toggleCards}');
    expect(src).toContain('onViewCardsPointerDown={handleButtonPointerDown}');
    // 「記靈感」不動，不進標點列
    const bar = read('../components/SymbolBar.tsx');
    expect(bar).not.toContain('QUICK_IDEA');
  });

  it('只在手機直拿顯示；顯示時頁首與拇指區的「看卡片」收起；觸控區 44×44', () => {
    const css = read('../components/symbolBar.css');
    expect(ruleBody(css, '.symbol-bar-cards {')).toMatch(/display:\s*none/);
    expect(ruleBody(css, '.symbol-bar-cards {')).toMatch(/min-width:\s*44px/);
    expect(ruleBody(css, '.symbol-bar-cards {')).toMatch(/min-height:\s*44px/);
    expect(css).toMatch(/html\[data-layout="phone-portrait"\] \.symbol-bar-cards \{ display: inline-flex; \}/);
    expect(css).toMatch(
      /html\[data-layout="phone-portrait"\] \.editor\.has-symbol-bar \.view-cards-button,\s*html\[data-layout="phone-portrait"\] \.editor\.has-symbol-bar \.thumb-cards-button \{ display: none; \}/,
    );
    // 中等、寬版、橫拿沒有這類規則：入口不變
    expect(css).not.toMatch(/data-layout="(medium|wide|phone-landscape)"\] \.editor\.has-symbol-bar \.view-cards-button/);
  });
});

describe('WO-156 A 返工：手機直拿任何狀態都只留一顆看卡片', () => {
  const css = read('../components/symbolBar.css');
  const editor = read('./EditorPane.tsx');

  it('鍵盤收起且拇指區看得到：收起頁首那顆；規則只在「沒有 is-keyboard 且拇指區沒 hidden」時成立', () => {
    expect(css).toContain(
      'html[data-layout="phone-portrait"] .editor:not(.is-keyboard):has(.thumb-bar:not([hidden])) .view-cards-button { display: none; }',
    );
  });

  it('拇指區被鍵盤收起或被搜尋縮圖列取代時，沒有任何規則收起頁首那顆（至少留一顆）', () => {
    // 收起頁首看卡片的規則只有兩條：標點列顯示（它自己有一顆）、拇指區看得到
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code.match(/\.view-cards-button/g)).toHaveLength(2);
    expect(code).toContain('.editor.has-symbol-bar .view-cards-button');
    // 拇指區本身在鍵盤開、專注模式才收起；搜尋縮圖列時用 hidden 屬性，與上面 :not([hidden]) 對上
    const focusCss = read('./focusMode.css');
    // 已知限制（九方原則：極端情況只記錄）：欄寬 ≤340px 時頁首「看卡片」本來就收起，維持原狀；
    // 這種窄欄在鍵盤開著又收起標點列時暫時沒有看卡片，收起鍵盤或重新打開標點列即可。
    const focusCode = focusCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(focusCode).toContain('@container writing-editor (max-width: 340px)');
    expect(focusCss).toContain('.editor.is-keyboard .thumb-bar {\n  display: none !important;');
    expect(editor).toContain('hidden={Boolean(search?.thumb)}');
  });

  it('頁首與拇指區的看卡片仍在標記裡（只靠 CSS 收起，事件處理不動）', () => {
    expect(editor).toContain('data-testid="toggle-cards-topbar"');
    expect(editor).toContain('data-testid="thumb-cards-button"');
  });
});

describe('WO-156 B：兩種舊版改名一致', () => {
  it('自動留的舊版（目錄長按章節）與我自己留的版本（寫作頁「⋯」）', () => {
    expect(copy.TREE_FIND_VERSION).toBe('自動留的舊版');
    expect(versionCopy.VERSION_MENU_OPEN).toBe('我自己留的版本');
    expect(versionCopy.VERSION_SHEET_TITLE).toBe('我自己留的版本');
    expect(versionCopy.VERSION_CLOSE_ARIA).toContain('我自己留的版本');
  });

  it('兩邊空白提示互相指路', () => {
    expect(copy.TREE_VERSION_EMPTY).toContain('我自己留的版本');
    expect(versionCopy.VERSION_EMPTY_HINT).toContain('自動留的舊版');
  });

  it('給使用者看的文字沒有殘留「找回舊版」；App 版號標題不改', () => {
    expect(ABOUT_VERSION_TITLE).toBe('版本');
    for (const file of ['../copy/userFacing.ts', '../copy/manuscriptVersionCopy.ts', '../screens/WriteScreen.tsx', '../screens/EditorPane.tsx']) {
      const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(code, file).not.toContain('找回舊版');
    }
  });
});

describe('WO-156 C／D：刪除救回處寫明對象、存檔說明', () => {
  it('最近刪除的章幕、最近刪除的卡片', () => {
    expect(copy.TREE_FIND_DELETED).toBe('最近刪除的章幕');
    expect(read('../copy/cardEditCopy.ts')).toContain("DELETED_CARDS_TITLE = '最近刪除的卡片'");
    expect(read('../copy/navMemoryCopy.ts')).toContain('可到最近刪除的卡片找回');
  });

  it('檔案頁兩句說明；按鈕名稱不變', () => {
    expect(copy.SAVE_AS_HINT_FILES_APP).toBe('存一份到「檔案」App');
    expect(copy.SAVE_AS_HINT_PICK).toBe('存一份到你選的位置');
    expect(copy.stashDraftHint(false)).toBe('只留在這支手機的 App 空間，防止掉字');
    const files = read('./FilesScreen.tsx');
    expect(files).toContain('{SAVE_AS_HINT_FILES_APP}');
    expect(files).toContain('{SAVE_AS_HINT_PICK}');
    expect(files).toContain('另存專案');
    expect(files).toContain('<strong>立刻暫存稿子</strong>');
  });
});

describe('WO-156 E：首頁「或從文字檔匯入」小字連結', () => {
  it('只剩兩顆主按鈕；匯入是連結樣式 button，沿用 useImportTextFile 與原 data-testid', () => {
    expect(copy.IMPORT_TEXT_FILE_LINK).toBe('或從文字檔匯入');
    const home = read('./HomeScreen.tsx');
    expect(home).toContain('data-testid="import-text-file"');
    expect(home).toContain('className="home-import-link"');
    expect(home).toContain('onClick={importText.pick}');
    expect(home).toContain('useImportTextFile()');
    expect(home).toContain('importText.busy');
    expect(home).toContain('importText.error');
    // 主按鈕區（footer）內 class 含 button 的只剩兩顆
    const footer = home.slice(home.indexOf('<footer className="home-actions"'), home.indexOf('</footer>'));
    expect(footer.match(/className="button (primary|secondary)"/g)).toHaveLength(2);
  });

  it('連結觸控高度至少 44px；三鈕換行的舊說明已清掉', () => {
    const css = read('../styles/global.css');
    expect(ruleBody(css, '.home-import-link {')).toMatch(/min-height:\s*44px/);
    expect(css).not.toContain('三顆鈕（開新稿子、開啟稿子、匯入文字檔）');
  });
});

describe('WO-156 F：手機專注模式離開鈕在右下', () => {
  const css = read('./focusMode.css');

  it('直拿與橫拿：貼可見區域底部（鍵盤上方）、避開安全區、仍是 44 高、淡色', () => {
    // 直拿離開鈕下緣離可見底部 32px（在狀態列上方）；橫拿貼底 12px
    const offsets: Record<string, string> = { 'phone-portrait': '32px', 'phone-landscape': '12px' };
    for (const layout of ['phone-portrait', 'phone-landscape']) {
      const body = ruleBody(css, `html[data-focus-mode="true"][data-layout="${layout}"] .focus-exit-button {`);
      expect(body, layout).toContain(
        `top: calc(var(--vv-offset) + var(--vv-height) - ${offsets[layout]} - env(safe-area-inset-bottom, 0px))`,
      );
      expect(body, layout).toMatch(/transform:\s*translateY\(-100%\)/);
      expect(body, layout).toMatch(/right:\s*calc\(\d+px \+ env\(safe-area-inset-right, 0px\)\)/);
      expect(body, layout).toMatch(/height:\s*44px/);
      expect(body, layout).toMatch(/opacity:\s*0\.6/);
    }
  });

  it('中等、寬版維持右上', () => {
    for (const layout of ['medium', 'wide']) {
      const body = ruleBody(css, `html[data-focus-mode="true"][data-layout="${layout}"] .focus-exit-button {`);
      expect(body, layout).toMatch(/top:\s*16px/);
      expect(body, layout).toMatch(/right:\s*24px/);
    }
  });

  it('直拿：離開鈕完全在底部狀態列上方（下緣偏移 ≥ 狀態列下緣 6px＋高度 20px＋空隙 6px），且正文底部留白蓋過鈕上緣', () => {
    const px = (text: string, re: RegExp) => Number(text.match(re)?.[1]);
    const exit = ruleBody(css, 'html[data-focus-mode="true"][data-layout="phone-portrait"] .focus-exit-button {');
    const exitBottom = px(exit, /- (\d+)px - env\(safe-area-inset-bottom/);
    // 狀態列：下緣在 --focus-status-gap（6px）處；12px 字、預留 20px 高
    const status = ruleBody(css, 'html[data-focus-mode="true"][data-layout="phone-portrait"] .focus-bottom-status,');
    const statusGap = px(status, /--focus-status-gap:\s*(\d+)px/);
    const statusTop = statusGap + 20;
    expect(exitBottom - statusTop).toBeGreaterThanOrEqual(6);
    const exitTop = exitBottom + 44;
    const editor = ruleBody(css, 'html[data-focus-mode="true"][data-layout="phone-portrait"] .editor {\n  padding-bottom');
    const padding = px(editor, /padding-bottom:\s*calc\((\d+)px \+ env\(safe-area-inset-bottom, 0px\)\)/);
    expect(padding).toBeGreaterThan(exitTop);
  });

  it('橫拿有標點列：展開後的離開鈕整顆移到標點列上方（下緣 ≥ 留白 26px＋標點列 40px＋空隙 6px），不蓋標點', () => {
    const body = ruleBody(
      css,
      'html[data-focus-mode="true"][data-layout="phone-landscape"] .editor.has-symbol-bar .focus-exit-button.is-expanded {',
    );
    const lift = Number(body.match(/- (\d+)px - env\(safe-area-inset-bottom/)?.[1]);
    expect(lift).toBeGreaterThanOrEqual(26 + 40 + 6);
    // 沒展開的圓鈕（44px）仍在標點列右側預留的 72px 內：右緣 12px＋寬 44px
    const symbolCss = read('../components/symbolBar.css');
    expect(symbolCss).toContain('padding-right: calc(72px');
    expect(12 + 44).toBeLessThanOrEqual(72);
    // 直拿離開鈕點一次就離開、不展開：沒有直拿的 is-expanded 規則
    expect(css).not.toMatch(/phone-portrait"\] \.focus-exit-button\.is-expanded/);
  });

  it('橫拿：沒有標點列時底部留白 64px；有標點列由標點列右側內縮讓出', () => {
    const body = ruleBody(css, 'html[data-focus-mode="true"][data-layout="phone-landscape"] .editor:not(.has-symbol-bar) {');
    expect(body).toMatch(/padding-bottom:\s*calc\(64px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  });

  it('只改位置：兩段式防誤觸的狀態與元件沒動', () => {
    const src = read('./EditorPane.tsx');
    expect(src).toContain("layoutMode === 'phone-landscape'");
    expect(src).toContain("landscapeExitReducer(landscapeExitState, { type: 'click' })");
    expect(src).toContain('onClick={handleExitClick}');
  });
});

describe('WO-156 版號', () => {
  it('0.20.0：package.json、package-lock.json 最上層與 packages[""]', () => {
    const pkg = JSON.parse(read('../../package.json')) as { version: string };
    const lock = JSON.parse(read('../../package-lock.json')) as { version: string; packages: { '': { version: string } } };
    expect(pkg.version).toBe('0.20.0');
    expect(lock.version).toBe('0.20.0');
    expect(lock.packages[''].version).toBe('0.20.0');
  });
});
