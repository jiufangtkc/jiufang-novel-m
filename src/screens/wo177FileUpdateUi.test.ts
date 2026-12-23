/**
 * WO-177：介面接線（node 環境：靜態畫面輸出＋原始碼檢查，不依賴 jsdom）。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FileUpdateDialog } from './FileUpdateHost';

const src = (path: string) => readFileSync(path, 'utf8');

describe('四個視窗的字與按鈕', () => {
  const render = (step: 'replace' | 'both' | 'discard' | 'pick') =>
    renderToStaticMarkup(createElement(FileUpdateDialog, { step, onAnswer: () => undefined }));

  it('情境 B：標題、說明與兩顆按鈕', () => {
    const html = render('replace');
    expect(html).toContain('開啟時的那個檔案和上次讀到的不一樣');
    expect(html).toContain('會先把這個裝置上現在的內容留一份');
    expect(html).toMatch(/data-testid="file-update-replace"[^>]*>換成檔案裡的內容</);
    expect(html).toMatch(/data-testid="file-update-cancel"[^>]*>先不要</);
  });
  it('情境 C：四顆按鈕依序', () => {
    const html = render('both');
    expect(html).toContain('兩邊都有改過');
    const order = ['保留這個裝置上的稿子', '先另存這個裝置上的稿子，再換成檔案裡的內容', '換成檔案裡的內容（換掉這個裝置上的改動）', '>取消<'].map((t) => html.indexOf(t));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it('情境 C 二次確認、情境 D 選檔詢問', () => {
    expect(render('discard')).toContain('要換成檔案裡的內容嗎？');
    expect(render('discard')).toContain('換之前會先留一份，但之後不一定找得回來。');
    const pick = render('pick');
    expect(pick).toContain('這份稿子還沒記住開啟時的那個檔案。要現在選一次那個檔案來比對嗎？');
    expect(pick).toContain('選檔案比對');
  });
});

describe('接線', () => {
  it('首頁不新增按鈕：卡片上只有原本的 × 與「留下這一份」；點卡片開稿時才安靜比對', () => {
    const home = src('src/screens/HomeScreen.tsx');
    expect(home).toMatch(/fileUpdate\s*\.checkOnOpen\(project\.id\)/);
    expect(home).not.toContain('checkNow');
    expect(home).not.toContain('FILE_UPDATE_BUTTON');
    // 手機（沒有檔案把手能力）與沒有原檔的稿子照舊直接開。
    expect(home).toContain('if (!canPickLocalFiles() || !project.hasExternalFile) return;');
  });

  it('存檔頁：「檢查稿件更新」在「開啟與關閉」最上面（開啟別的稿子正上方），只在電腦版且支援檔案把手時顯示', () => {
    const files = src('src/screens/FilesScreen.tsx');
    const row = files.indexOf('data-testid="check-file-update"');
    const open = files.indexOf('data-testid="open-other-file"');
    const head = files.indexOf('{FILES_GROUP_OPEN_CLOSE}</h2>');
    expect(head).toBeGreaterThan(0);
    expect(row).toBeGreaterThan(head);
    expect(row).toBeLessThan(open);
    expect(files).toContain('{computer && supportsDirectWriteback ? (');
    expect(files).toContain('FILE_UPDATE_CHECKING');
    expect(files).toContain('FILE_UPDATE_ROW_HINT');
    expect(files).toContain('className="setting-row"');
  });

  it('小提示：按鈕才請求讀取權限（手動模式），不在開稿時跳瀏覽器授權窗', () => {
    const host = src('src/screens/FileUpdateHost.tsx');
    expect(host).toContain("run(hintProjectId, 'manual')");
    expect(host).toContain("actions.checkFileUpdate({ projectId, mode, ui })");
    expect(host).toContain('data-testid="file-update-hint"');
    expect(host).toContain('data-testid="file-update-hint-close"');
    const home = src('src/screens/HomeScreen.tsx');
    expect(home).toContain("checkOnOpen");
    expect(src('src/state/fileUpdateCheck.ts')).toMatch(/mode === 'quiet'\) return \{ kind: 'needs-permission' \}/);
  });

  it('App 外殼掛上 FileUpdateProvider', () => {
    expect(src('src/App.tsx')).toContain('<FileUpdateProvider>');
  });
});
