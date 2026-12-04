import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RELEASE_NOTES } from '../data/whatsNew';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import { APP_VERSION } from './aboutCopy';
import * as dataset from './datasetExportCopy';
import {
  DATASET_DOC_SUBTITLE,
  DATASET_EMPTY_SELECTION,
  DATASET_EXPORT_BUTTON,
  DATASET_EXPORT_HINT,
  DATASET_EXPORT_TITLE,
  DATASET_NO_CARDS,
  DATASET_PICKER_TITLE,
  DATASET_SCOPE_ALL,
  DATASET_SCOPE_SELECTED,
  DATASET_SELECTED_NO_CARDS,
  DATASET_UNTITLED_CARD,
  datasetCategoryLabel,
  datasetChapterLine,
  datasetExportDate,
  datasetSelectionSummary,
  datasetStoryOrderLine,
  datasetStoryTimeLine,
} from './datasetExportCopy';
import {
  EXPORT_CANCEL,
  EXPORT_CONFIRM,
  EXPORT_DEVICE_FAIL,
  EXPORT_PICKER_CANCEL,
  EXPORT_PICKER_DONE,
  EXPORT_READY_HINT,
  EXPORT_SAVE_FILE,
  EXPORT_SELECT_ALL,
  EXPORT_SELECT_NONE,
  EXPORT_WORKING,
  EXPORT_DIALOG_TITLE,
  EXPORT_FULL_TEXT_BUTTON,
  EXPORT_FULL_TEXT_HINT,
  timelineStoryOrderPhone,
} from './userFacing';

/**
 * WO-153：資料集匯出新增用字（九方 2026-12-04 核准的畫面用字表）逐字鎖死。
 * 簡體字檢查沿用專案既有做法（字元與用語清單）；「准」「只」是繁體也常用，不列入。
 */

const SIMPLIFIED_CHARS = '这个们还开关说么为见后从两乐书页应当发会来对样储时间转导选项设显击钮档传该尝状态栏载录运种单务总带给组决项范围类别资';
const CHINA_TERMS = ['软件', '默认', '视频', '内存', '缓存', '信息', '文件夹', '导出', '数据集'];
const AI_TONE = ['系統已成功', '旨在', '賦能', '值得一提', '不僅', '！', '!', '——', '—', '😀', '✨'];

function everyNewText(): string[] {
  return [
    DATASET_EXPORT_BUTTON,
    DATASET_EXPORT_HINT,
    DATASET_EXPORT_TITLE,
    DATASET_SCOPE_ALL,
    DATASET_SCOPE_SELECTED,
    DATASET_PICKER_TITLE,
    DATASET_NO_CARDS,
    DATASET_EMPTY_SELECTION,
    DATASET_SELECTED_NO_CARDS,
    DATASET_DOC_SUBTITLE,
    DATASET_UNTITLED_CARD,
    datasetSelectionSummary(0),
    datasetSelectionSummary(3),
    datasetCategoryLabel('角色', 5),
    datasetStoryTimeLine('十年前・冬'),
    datasetChapterLine('第一章'),
    datasetStoryOrderLine(3),
    datasetExportDate(new Date(2026, 11, 4)),
    dataset.DATASET_FILENAME_LABEL,
    dataset.DATASET_FILENAME_SELECTED,
    ...RELEASE_NOTES[1]!.items,
  ];
}

describe('WO-153 資料集匯出用字（逐字鎖死）', () => {
  it('畫面用字表', () => {
    expect(DATASET_EXPORT_BUTTON).toBe('匯出資料集');
    // WO-155：說明改成同時提到 Word、網頁與 Excel。
    expect(DATASET_EXPORT_HINT).toBe('可把角色、世界觀等卡片匯出成 Word、網頁，或匯出成 Excel 方便給人檢閱。');
    expect(DATASET_EXPORT_TITLE).toBe('匯出資料集');
    expect(DATASET_SCOPE_ALL).toBe('整份資料集');
    expect(DATASET_SCOPE_SELECTED).toBe('自選分類');
    expect(DATASET_PICKER_TITLE).toBe('選擇分類');
    expect(DATASET_NO_CARDS).toBe('這份稿子還沒有資料卡，先新增一張再匯出。');
    expect(DATASET_EMPTY_SELECTION).toBe('請先選要匯出的分類。');
    expect(DATASET_DOC_SUBTITLE).toBe('資料集');
    expect(DATASET_UNTITLED_CARD).toBe('（沒有標題的卡片）');
    expect(datasetStoryTimeLine('十年前・冬')).toBe('故事時間：十年前・冬');
    expect(datasetChapterLine('第一章')).toBe('出現在哪一章：第一章');
    expect(datasetStoryOrderLine(3)).toBe('故事裡第 3 件');
  });

  it('表格以外新增的字（工單第 7 節沒有的）：只有這幾句，短而口語', () => {
    expect(DATASET_SELECTED_NO_CARDS).toBe('選的分類裡還沒有資料卡，換個分類試試。');
    expect(datasetSelectionSummary(0)).toBe('請先選要匯出的分類。');
    expect(datasetSelectionSummary(3)).toBe('已選 3 個分類');
    expect(datasetCategoryLabel('角色', 5)).toBe('角色（5）');
    expect(datasetExportDate(new Date(2026, 11, 4, 14, 1))).toBe('2026年12月4日');
    expect(datasetExportDate(new Date(2026, 0, 9))).toBe('2026年1月9日');
    expect(dataset.DATASET_TASK_OPEN).toBe('☐');
    expect(dataset.DATASET_TASK_DONE).toBe('☑');
  });

  it('「故事裡第 N 件」與既有時間線用字一致', () => {
    expect(datasetStoryOrderLine(7)).toBe(timelineStoryOrderPhone(7));
  });

  it('沿用既有正文匯出的用字，不另寫一份、也沒被改寫', () => {
    expect(EXPORT_SELECT_ALL).toBe('全選');
    expect(EXPORT_SELECT_NONE).toBe('取消全選');
    expect(EXPORT_PICKER_DONE).toBe('確定');
    expect(EXPORT_PICKER_CANCEL).toBe('取消');
    expect(EXPORT_CANCEL).toBe('取消');
    expect(EXPORT_CONFIRM).toBe('匯出');
    expect(EXPORT_SAVE_FILE).toBe('儲存檔案');
    expect(EXPORT_WORKING).toBe('正在準備檔案，請稍候。');
    expect(EXPORT_DEVICE_FAIL).toBe('這個裝置目前無法匯出，請稍後再試。');
    expect(EXPORT_READY_HINT).toBe('檔案已備妥，請按「儲存檔案」。');
    // 既有正文匯出用字不動
    expect(EXPORT_DIALOG_TITLE).toBe('匯出稿子');
    expect(EXPORT_FULL_TEXT_BUTTON).toBe('匯出全文');
    expect(EXPORT_FULL_TEXT_HINT).toBe('把全文或自選章節匯出成一個 Word 或 TXT 檔');
  });

  it('新增用字都是臺灣繁體中文：沒有簡體字、中國用語；沒有 AI 腔、驚嘆號、表情符號、連用破折號', () => {
    for (const text of everyNewText()) {
      for (const char of SIMPLIFIED_CHARS) expect(text.includes(char), `「${text}」含簡體字「${char}」`).toBe(false);
      for (const word of CHINA_TERMS) expect(text.includes(word), `「${text}」含中國用語「${word}」`).toBe(false);
      for (const tone of AI_TONE) expect(text.includes(tone), `「${text}」含「${tone}」`).toBe(false);
    }
    // 技術名稱與內部代號不外露
    for (const text of [DATASET_EXPORT_HINT, DATASET_NO_CARDS, DATASET_SELECTED_NO_CARDS]) {
      expect(text).not.toMatch(/\.db|jiufangm_|ai_chat|Markdown/);
    }
  });

  it('資料集匯出相關新程式檔也不含簡體字', () => {
    const files = [
      './datasetExportCopy.ts',
      '../domain/datasetExport.ts',
      '../domain/datasetDocx.ts',
      '../screens/DatasetExportDialog.tsx',
      '../screens/datasetExportDialogModel.ts',
    ];
    for (const file of files) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      for (const char of SIMPLIFIED_CHARS) expect(source.includes(char), `${file} 含簡體字「${char}」`).toBe(false);
      for (const word of CHINA_TERMS) expect(source.includes(word), `${file} 含中國用語「${word}」`).toBe(false);
    }
  });
});

describe('WO-153 版號與改版說明', () => {
  it('版號 0.20.0（WO-156；package.json、package-lock.json 最上層與 packages[""]、APP_VERSION），schema 仍 14', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8')) as {
      version: string;
      packages: { '': { version: string } };
    };
    expect(pkg.version).toBe('0.20.0');
    expect(lock.version).toBe('0.20.0');
    expect(lock.packages[''].version).toBe('0.20.0');
    expect(APP_VERSION).toBe('0.20.0');
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
  });

  it('0.17.0 的改版說明逐字保留（WO-156 起移到第四筆）；0.16.2 以下接在後面且順序不變', () => {
    expect(RELEASE_NOTES[3]).toEqual({
      version: '0.17.0',
      items: [
        '檔案頁新增「匯出資料集」：可把角色、世界觀等卡片匯出成一個 Word 檔，方便寫作品介紹或交給合作對象。預設匯出整份資料集，也可以只勾選某幾個分類。最近刪除的卡片不會進這個檔。',
      ],
    });
    expect(RELEASE_NOTES.slice(4, 9).map((note) => note.version)).toEqual(['0.16.2', '0.16.1', '0.16.0', '0.15.0', '0.14.0']);
  });

  it('0.16.2 與 0.16.1 的改版說明逐字不動', () => {
    expect(RELEASE_NOTES[4]).toEqual({
      version: '0.16.2',
      items: [
        '寫作頁的「上次存檔」、首頁的「上次編輯」，在你開啟一份稿子檔後，會改成顯示這份檔最後被存過的時間，不再只記住這個裝置自己上次存檔的時間。請用「開啟稿子」選那份檔才會更新；只從最近清單點進去，不會自己去對雲端。',
      ],
    });
    expect(RELEASE_NOTES[5]).toEqual({
      version: '0.16.1',
      items: [
        '在 iPhone、iPad 加到主畫面的 App 裡，頂部狀態列改成獨立一條，不再把書名、章名和右上按鈕蓋成黑黑的。修好上線後，請把主畫面上的圖示刪掉，再從 Safari 加一次，新設定才會生效。',
      ],
    });
  });
});
