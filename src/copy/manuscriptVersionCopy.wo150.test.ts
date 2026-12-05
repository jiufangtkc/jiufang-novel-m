import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ManuscriptVersionSheet,
  formatVersionTimeWithSeconds,
  resolveSaveVersionFeedback,
  resolveUndoBookEvictionFeedback,
} from '../components/ManuscriptVersionSheet';
import { RELEASE_NOTES } from '../data/whatsNew';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import { isLargeBookFile } from '../domain/bookFileSize';
import { createManuscriptVersion, type ManuscriptVersion } from '../domain/manuscriptVersions';
import * as copy from './manuscriptVersionCopy';

describe('WO-150 用字（照白話版表格，鎖死字串）', () => {
  it('全書用量與提醒', () => {
    expect(copy.bookVersionUsageSummary(80, 120000)).toBe('全書版本 80／200 份，合計約 120,000 字');
    expect(copy.VERSION_BOOK_NEAR_HINT).toBe('全書版本快滿了，建議先整理沒有備註的舊版。');
    expect(copy.VERSION_BOOK_CONFIRM_BODY).toBe(
      '再存這一份會超過全書版本上限，將清掉最舊、而且沒寫備註的版本。要繼續嗎？',
    );
    expect(copy.versionBookEvictedHint(3)).toBe('已存成新版本，並清掉 3 份最舊、沒有備註的舊版。');
    expect(copy.VERSION_BOOK_FULL_LOCKED_HINT).toBe(
      '全書版本已滿，而且都有備註。請先丟掉不需要的，再存新的。',
    );
    expect(copy.FILE_SIZE_LARGE_HINT).toBe('這份稿子檔比較大了，建議抽空整理版本，或另存一份備份。');
    expect(copy.LOCAL_STORAGE_FALLBACK_HINT).toBe(
      '這個裝置的暫存可能不穩，請盡快另存成檔案，以免字沒留下。',
    );
    expect(copy.LOCAL_BOOK_MIGRATE_FAIL_HINT).toBe('這份未存檔稿還沒搬成功，請先另存成檔案。');
    expect(copy.FILE_SIZE_LARGE_BYTES).toBe(10 * 1024 * 1024);
  });

  it('確認畫面每列：章名、份數、最舊時間；章名空白用「未命名章節」', () => {
    expect(copy.versionBookEvictionLine('第一章', '2026-12-03 10:00')).toBe('第一章（2026-12-03 10:00）');
    expect(copy.versionBookEvictionLine('  ', 't')).toContain('未命名章節');
  });

  it('同章兩份同一分鐘存下的版本：確認清單的列文字不相同（秒數、序號、字數、備註）', () => {
    const base = 1_764_000_000_000;
    const a = createManuscriptVersion({
      version_id: 'a',
      chapter_id: 'c1',
      chapter_title_snapshot: '同一章',
      content: '一二三',
      saved_at_ms: base,
    });
    const b = createManuscriptVersion({
      version_id: 'b',
      chapter_id: 'c1',
      chapter_title_snapshot: '同一章',
      content: '一二三',
      saved_at_ms: base, // 連秒數都一樣，只能靠序號分辨
    });
    const c = createManuscriptVersion({
      version_id: 'c',
      chapter_id: 'c1',
      chapter_title_snapshot: '同一章',
      content: '一二三四',
      note: '改稿前',
      saved_at_ms: base + 7_000,
    });
    const line = (v: ManuscriptVersion, i: number) =>
      copy.versionBookEvictionLine(
        v.chapter_title_snapshot,
        formatVersionTimeWithSeconds(v.saved_at_ms),
        i + 1,
        v.word_count,
        v.note,
      );
    const lines = [line(a, 0), line(b, 1), line(c, 2)];
    expect(new Set(lines).size).toBe(3);
    expect(lines[2]).toContain('4 字');
    expect(lines[2]).toContain('備註：改稿前');
    expect(formatVersionTimeWithSeconds(base)).not.toBe(formatVersionTimeWithSeconds(base + 7_000));
  });

  it('復原提示：暫存失敗不說已放回並保留復原列；成功才說已放回', () => {
    expect(resolveUndoBookEvictionFeedback({ kind: 'restored', persisted: false })).toEqual({
      message: copy.VERSION_SAVE_STASH_FAIL_HINT,
      keepUndo: true,
    });
    expect(resolveUndoBookEvictionFeedback({ kind: 'restored', persisted: true })).toEqual({
      message: copy.VERSION_BOOK_EVICTED_UNDONE_HINT,
      keepUndo: false,
    });
    expect(resolveUndoBookEvictionFeedback({ kind: 'read-only' }).keepUndo).toBe(false);
  });

  it('零份時也顯示全書用量列', () => {
    const html = renderToStaticMarkup(
      createElement(ManuscriptVersionSheet, {
        open: true,
        projectId: 'p-zero',
        chapterId: 'c1',
        chapterTitle: '第 1 章',
        versions: [],
        bookVersions: [],
        versionRead: { kind: 'absent' },
        layoutMode: 'phone-portrait',
        isComposing: () => false,
        onClose: () => undefined,
        onSaveVersion: async () => ({ kind: 'saved', noticeCode: 'saved' }),
        onUpdateNote: async () => ({ kind: 'updated' }),
        onDiscard: async () => ({ kind: 'discarded' }),
        onUndoDiscard: async () => ({ kind: 'restored' }),
        onRestoreVersion: async () => ({ status: 'no-target' }),
      } as never),
    );
    expect(html).toContain('全書版本 0／200 份，合計約 0 字');
  });

  it('不使用「您」、「這台」、簡體字與中國用語', () => {
    const source = readFileSync(new URL('./manuscriptVersionCopy.ts', import.meta.url), 'utf8');
    // 只檢查畫面用字，不檢查註解（WO-140 檔頭註解本身就寫著「不使用『您』」）。
    const text = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(text).not.toContain('您');
    expect(text).not.toContain('這台');
    const simplified = '这个们还时开关说么为见后从两乐书页应当发会来对样';
    for (const char of simplified) expect(text.includes(char)).toBe(false);
    for (const word of ['软件', '默认', '视频', '内存', '缓存', '信息']) {
      expect(text.includes(word)).toBe(false);
    }
  });
});

describe('WO-150 畫面回饋', () => {
  const v = (n: number): ManuscriptVersion =>
    createManuscriptVersion({
      version_id: `v${n}`,
      chapter_id: `c${n}`,
      chapter_title_snapshot: `第 ${n} 章`,
      content: `內容 ${n}`,
      saved_at_ms: 1_764_000_000_000 + n,
    });

  it('清了全書舊版後顯示「已存成新版本，並清掉 ○ 份」', () => {
    const res = resolveSaveVersionFeedback({
      kind: 'saved',
      noticeCode: 'saved-evicted-book-oldest',
      persisted: true,
      bookEvictedVersions: [v(1), v(2)],
    });
    expect(res).toEqual({ message: copy.versionBookEvictedHint(2), clearDraft: true });
  });

  it('暫存沒成功時，即使清了舊版也不能顯示成已存', () => {
    const res = resolveSaveVersionFeedback({
      kind: 'saved',
      noticeCode: 'saved-evicted-book-oldest',
      persisted: false,
      bookEvictedVersions: [v(1)],
    });
    expect(res.message).toBe(copy.VERSION_SAVE_STASH_FAIL_HINT);
    expect(res.clearDraft).toBe(false);
  });

  it('全書都有備註：顯示全書句；該章都有備註仍是原本那句', () => {
    expect(resolveSaveVersionFeedback({ kind: 'blocked-full', reasonCode: 'book-all-noted-full' }).message).toBe(
      copy.VERSION_BOOK_FULL_LOCKED_HINT,
    );
    expect(
      resolveSaveVersionFeedback({ kind: 'blocked-full', reasonCode: 'all-manual-noted-full' }).message,
    ).toBe(copy.VERSION_FULL_LOCKED_HINT);
    expect(resolveSaveVersionFeedback({ kind: 'blocked-full' }).message).toBe(copy.VERSION_FULL_LOCKED_HINT);
  });

  it('版本清單顯示全書用量；接近 160 份時出現提醒，仍可儲存', () => {
    const many = Array.from({ length: 165 }, (_, i) => v(i + 1));
    const html = renderToStaticMarkup(
      createElement(ManuscriptVersionSheet, {
        open: true,
        projectId: 'p-test',
        chapterId: 'c1',
        chapterTitle: '第 1 章',
        versions: many.filter((item) => item.chapter_id === 'c1'),
        bookVersions: many,
        versionRead: { kind: 'ok', revision: 1, versions: many },
        layoutMode: 'phone-portrait',
        isComposing: () => false,
        onClose: () => undefined,
        onSaveVersion: async () => ({ kind: 'saved', noticeCode: 'saved' }),
        onUpdateNote: async () => ({ kind: 'updated' }),
        onDiscard: async () => ({ kind: 'discarded' }),
        onUndoDiscard: async () => ({ kind: 'restored' }),
        onRestoreVersion: async () => ({ status: 'no-target' }),
      } as never),
    );
    expect(html).toContain('data-testid="version-book-usage-summary"');
    expect(html).toContain('全書版本 165／200 份');
    expect(html).toContain('data-testid="version-book-near-hint"');
    expect(html).toContain(copy.VERSION_BOOK_NEAR_HINT);
    expect(html).toContain('data-testid="version-save-btn"');
    expect(html).not.toContain('data-testid="version-book-over-limit-hint"');
  });

  it('少於 160 份不提醒；超過 200 份顯示已超過、不自動刪', () => {
    const few = Array.from({ length: 10 }, (_, i) => v(i + 1));
    const render = (list: ManuscriptVersion[]) =>
      renderToStaticMarkup(
        createElement(ManuscriptVersionSheet, {
          open: true,
          projectId: 'p-test-2',
          chapterId: 'c1',
          chapterTitle: '第 1 章',
          versions: list.filter((item) => item.chapter_id === 'c1'),
          bookVersions: list,
          versionRead: { kind: 'ok', revision: 1, versions: list },
          layoutMode: 'phone-portrait',
          isComposing: () => false,
          onClose: () => undefined,
          onSaveVersion: async () => ({ kind: 'saved', noticeCode: 'saved' }),
          onUpdateNote: async () => ({ kind: 'updated' }),
          onDiscard: async () => ({ kind: 'discarded' }),
          onUndoDiscard: async () => ({ kind: 'restored' }),
          onRestoreVersion: async () => ({ status: 'no-target' }),
        } as never),
      );
    expect(render(few)).not.toContain('data-testid="version-book-near-hint"');
    const over = Array.from({ length: 205 }, (_, i) => v(i + 1));
    const html = render(over);
    expect(html).toContain('data-testid="version-book-over-limit-hint"');
    expect(html).toContain(copy.VERSION_BOOK_OVER_LIMIT_HINT);
  });
});

describe('WO-150 檔案頁 10 MiB 提醒', () => {
  it('超過 10 MiB 才提醒；剛好 10 MiB 不提醒；讀不到大小不提醒', () => {
    expect(isLargeBookFile(10 * 1024 * 1024)).toBe(false);
    expect(isLargeBookFile(10 * 1024 * 1024 + 1)).toBe(true);
    expect(isLargeBookFile(null)).toBe(false);
    expect(isLargeBookFile(undefined)).toBe(false);
    expect(isLargeBookFile(Number.NaN)).toBe(false);
    expect(isLargeBookFile(-5)).toBe(false);
  });
});

describe('WO-150 版號、改版說明、schema、預先快取', () => {
  it('版號已升 0.20.0（WO-156）、schema 仍 14、0.16.0 的改版說明在第七筆逐字不動', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      version: string;
    };
    const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8')) as {
      version: string;
      packages: { '': { version: string } };
    };
    expect(pkg.version).toBe('0.20.0');
    expect(lock.version).toBe('0.20.0');
    expect(lock.packages[''].version).toBe('0.20.0');
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
    expect(RELEASE_NOTES[0]?.version).toBe('0.20.0');
    expect(RELEASE_NOTES[1]?.version).toBe('0.19.0');
    expect(RELEASE_NOTES[2]?.version).toBe('0.18.0');
    expect(RELEASE_NOTES[3]?.version).toBe('0.17.0');
    expect(RELEASE_NOTES[4]?.version).toBe('0.16.2');
    expect(RELEASE_NOTES[5]?.version).toBe('0.16.1');
    expect(RELEASE_NOTES[6]).toEqual({
      version: '0.16.0',
      items: [
        '全書的稿子版本現在有總量上限；接近上限會先提醒，真的要清掉最舊、沒寫備註的版本前會先問你。有備註的版本不會被自動清掉。',
        '新開的稿子在第一次存成檔案以前，改放在比較寬敞的暫存位置，比較不容易因為暫存空間不足而丟字。還沒另存時，仍會顯示「還沒存成檔案」。',
      ],
    });
    expect(RELEASE_NOTES[7]?.version).toBe('0.15.0');
  });

  it('vite 預先快取排除 sqlite 輔助檔與 1024 圖示，但沒誤傷實際使用的檔案', () => {
    const config = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
    expect(config).toContain("'**/sqlite3-worker1-*.js'");
    expect(config).toContain("'**/sqlite3-opfs-async-proxy-*.js'");
    expect(config).toContain("'**/icon-1024.png'");
    const ignores = config.slice(config.indexOf('globIgnores'), config.indexOf('maximumFileSizeToCacheInBytes'));
    expect(ignores).not.toContain('bookWriteWorker');
    expect(ignores).not.toContain('wasm');
    expect(ignores).not.toContain('icon-192');
    expect(ignores).not.toContain('icon-512');
  });
});
