import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  RECOVER_BACK,
  RECOVER_KEEP_VERSION,
  RECOVER_TAB_DELETED,
  RECOVER_TAB_VERSIONS,
  RECOVER_TITLE,
} from '../copy/recoverCopy';
import { expectVersionsConsistent, releaseNote } from '../testing/versionGuard';
import { DeletedCardsList } from './DeletedCardsList';
import { ManuscriptVersionSheet } from './ManuscriptVersionSheet';
import { RecoverHub, RecoverSheet, recoverLists, recoverTabOf, type RecoverCounts } from './RecoverSheet';
import { TrashSheet } from './TrashSheet';

const noop = () => undefined;

const hub = (counts: RecoverCounts, tab: 'deleted' | 'versions' = 'deleted') =>
  renderToStaticMarkup(createElement(RecoverHub, { tab, counts, onTab: noop, onPick: noop }));

const versionSheet = (extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(ManuscriptVersionSheet, {
      open: true,
      projectId: 'p',
      chapterId: 'c1',
      chapterTitle: '【範例】第一章',
      versions: [],
      versionRead: { kind: 'absent' },
      layoutMode: 'phone-portrait',
      isComposing: () => false,
      onClose: noop,
      onSaveVersion: async () => ({ kind: 'read-only' as const }),
      onUpdateNote: async () => ({ kind: 'read-only' as const }),
      onDiscard: async () => ({ kind: 'read-only' as const }),
      onUndoDiscard: async () => ({ kind: 'read-only' as const }),
      onRestoreVersion: async () => ({ status: 'no-target' as const }),
      ...extra,
    }),
  );

describe('WO-167 找回外殼', () => {
  it('定稿字句逐字一致', () => {
    expect([RECOVER_TITLE, RECOVER_TAB_DELETED, RECOVER_TAB_VERSIONS, RECOVER_KEEP_VERSION, RECOVER_BACK]).toEqual([
      '找回',
      '刪掉的東西',
      '舊版本',
      '留一版',
      '‹ 找回',
    ]);
  });

  it('只列出這個入口做得到的清單，順序固定', () => {
    const all: RecoverCounts = { cards: 0, auto: 2, chapters: 1, manual: 0, trash: 3 };
    expect(recoverLists('deleted', all)).toEqual(['trash', 'chapters', 'cards']);
    expect(recoverLists('versions', all)).toEqual(['manual', 'auto']);
    expect(recoverLists('deleted', { chapters: 0, cards: 0 })).toEqual(['chapters', 'cards']);
    expect(recoverLists('versions', { auto: 0 })).toEqual(['auto']);
    expect(recoverLists('versions', { chapters: 0 })).toEqual([]);
  });

  it('清單屬於哪一個分頁', () => {
    expect(['trash', 'chapters', 'cards'].map((id) => recoverTabOf(id as 'trash'))).toEqual([
      'deleted',
      'deleted',
      'deleted',
    ]);
    expect(['manual', 'auto'].map((id) => recoverTabOf(id as 'auto'))).toEqual(['versions', 'versions']);
  });

  it('總頁：預設「刪掉的東西」，各列有名稱和筆數，沒有灰掉的鈕', () => {
    const html = hub({ trash: 3, chapters: 1, cards: 0, manual: 2, auto: 4 });
    expect(html).toMatch(/aria-selected="true" data-testid="recover-tab-deleted"/);
    expect(html).toContain('data-testid="recover-tab-versions"');
    for (const [id, name, count] of [
      ['trash', '刪稿暫存區', 3],
      ['chapters', '最近刪除的章幕', 1],
      ['cards', '最近刪除的卡片', 0],
    ] as const) {
      expect(html).toMatch(
        new RegExp(`data-testid="recover-row-${id}"><span>${name}</span><span class="recover-count">${count}</span>`),
      );
    }
    expect(html).not.toContain('recover-row-manual');
    expect(html).not.toContain('disabled');
  });

  it('舊版本分頁：兩列與份數', () => {
    const html = hub({ chapters: 0, cards: 0, manual: 2, auto: 4 }, 'versions');
    expect(html).toMatch(/recover-row-manual"><span>我自己留的版本<\/span><span class="recover-count">2</);
    expect(html).toMatch(/recover-row-auto"><span>自動留的舊版<\/span><span class="recover-count">4</);
    expect(html).not.toContain('recover-row-chapters');
  });

  it('沒有目前章：不出現「舊版本」分頁，也不出現刪稿暫存區', () => {
    const html = hub({ chapters: 1, cards: 0 }, 'versions');
    expect(html).not.toContain(RECOVER_TAB_VERSIONS);
    expect(html).not.toContain('recover-row-trash');
    expect(html).toContain('recover-row-chapters');
  });

  it('外殼：有關閉鈕；有給返回才顯示「‹ 找回」', () => {
    const shell = (onBack?: () => void) =>
      renderToStaticMarkup(
        createElement(RecoverSheet, { layoutMode: 'phone-portrait', onClose: noop, onBack, children: null }),
      );
    expect(shell()).toContain('data-testid="recover-close"');
    expect(shell()).toContain(`>${RECOVER_TITLE}</h2>`);
    expect(shell()).not.toContain(RECOVER_BACK);
    expect(shell(noop)).toContain(RECOVER_BACK);
  });

  it('刪稿暫存區與版本清單：從總頁進來才有「‹ 找回」', () => {
    const trash = (onBackToRecover?: () => void) =>
      renderToStaticMarkup(
        createElement(TrashSheet, {
          open: true,
          items: [],
          trashRead: { kind: 'absent' },
          nodes: [],
          layoutMode: 'phone-portrait',
          isComposing: () => false,
          onClose: noop,
          onBackToRecover,
          onUpdateReason: noop,
          onPutBack: noop,
          onDiscard: noop,
          onUndoDiscard: noop,
        }),
      );
    expect(trash()).not.toContain(RECOVER_BACK);
    expect(trash(noop)).toContain(RECOVER_BACK);
    expect(versionSheet()).not.toContain(RECOVER_BACK);
    expect(versionSheet({ onBackToRecover: noop })).toContain(RECOVER_BACK);
  });

  it('「留一版」打開時備註欄自動取得游標；一般打開不搶游標', () => {
    expect(versionSheet({ focusNote: true })).toMatch(/<input[^>]*autofocus=""[^>]*version-note-input|<input[^>]*version-note-input[^>]*autofocus=""/i);
    expect(versionSheet()).not.toMatch(/autofocus/i);
  });

  it('存新版本那一欄用新句；修改舊版備註那一欄維持舊句（九方 2026-12-11 13:13 定）', () => {
    const html = versionSheet({ focusNote: true });
    const saveInput = html.match(/<input[^>]*data-testid="version-note-input"[^>]*>/)?.[0] ?? '';
    expect(saveInput).toContain('placeholder="例如：交給編輯前、改結局前"');
    expect(html).not.toContain('例如「改稿前」');
  });

  it('卡片清單放進外殼時不重複標題與返回鈕', () => {
    const html = renderToStaticMarkup(
      createElement(DeletedCardsList, { embedded: true, deletedCards: [], categories: [], onRestore: noop }),
    );
    expect(html).toContain('data-testid="deleted-cards-pane"');
    expect(html).not.toContain('deleted-cards-back-btn');
    expect(html).not.toContain('<h2');
  });

  it('版號一致，0.23.0 有兩句改版說明，0.23.1 只有資料集一句', () => {
    expectVersionsConsistent();
    const two = [
      '救回東西集中到『找回』，分成『刪掉的東西』和『舊版本』兩頁。',
      '寫作頁的 ⋯ 多了『留一版』，可以隨時把現在的稿子留一份。',
    ];
    expect(releaseNote('0.23.0').items).toEqual(two);
    expect(releaseNote('0.23.1').items).toEqual([
      '資料集最下方的「最近刪除的卡片」也接到「找回」，按「‹ 找回」可以回總頁。',
    ]);
  });
});
