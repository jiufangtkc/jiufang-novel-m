import { describe, expect, it } from 'vitest';
import { expectReleaseNoteOrder, expectVersionsConsistent, releaseNote } from '../testing/versionGuard';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import { BOOK_SEARCH_TAB_SEARCH, BOOK_SEARCH_TAB_TREE } from './bookSearchCopy';
import {
  OUTLINE_EMPTY_SUMMARY,
  OUTLINE_NO_CHAPTERS,
  OUTLINE_ORGANIZE,
  OUTLINE_REGION_ARIA,
  OUTLINE_SUMMARY_FULL,
  OUTLINE_TAB,
  OUTLINE_WRITE_SUMMARY,
  outlineEditAria,
  outlineOpenAria,
  outlineWords,
} from './outlineCopy';
import { TREE_ORGANIZE } from './userFacing';
import { OUTLINE_SUMMARY_LIMIT } from '../domain/chapterOutline';

describe('WO-148 大綱用字（暫定，鎖死）', () => {
  it('分頁與各狀態用字', () => {
    expect(OUTLINE_TAB).toBe('大綱');
    expect(OUTLINE_REGION_ARIA).toBe('大綱');
    expect(OUTLINE_EMPTY_SUMMARY).toBe('還沒寫摘要');
    expect(OUTLINE_WRITE_SUMMARY).toBe('寫摘要');
    expect(OUTLINE_SUMMARY_FULL).toBe('摘要最多 60 字');
    expect(OUTLINE_ORGANIZE).toBe('整理目錄');
    expect(OUTLINE_ORGANIZE).toBe(TREE_ORGANIZE);
    expect(OUTLINE_NO_CHAPTERS).toContain('還沒有章');
  });

  it('上限是 60，用字跟上限同一個數字', () => {
    expect(OUTLINE_SUMMARY_LIMIT).toBe(60);
    expect(OUTLINE_SUMMARY_FULL).toContain(String(OUTLINE_SUMMARY_LIMIT));
  });

  it('讀螢幕用字以實際節點名稱帶入', () => {
    expect(outlineOpenAria('第三章')).toBe('打開「第三章」接著寫');
    expect(outlineEditAria('第三章')).toBe('編輯「第三章」的摘要');
    expect(outlineWords(1234)).toBe('1,234 字');
  });

  it('版號五處一致；存檔結構仍是第 14 版；0.14.0 的改版說明逐字不動', () => {
    expectVersionsConsistent();
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
    expect(releaseNote('0.14.0')).toEqual({
      version: '0.14.0',
      items: [
        '寫作區的目錄新增「大綱」：可依卷、章、幕俯瞰全書，每一章標題後面帶一兩行摘要。',
        '摘要可在大綱裡直接改；還沒寫時會先顯示該章開頭幾行。點章名就能進那一章接著寫。',
      ],
    });
    expectReleaseNoteOrder(['0.14.0', '0.13.0']);
  });

  it('既有分頁用字沒被動到', () => {
    expect(BOOK_SEARCH_TAB_TREE).toBe('目錄');
    expect(BOOK_SEARCH_TAB_SEARCH).toBe('搜尋');
  });
});
