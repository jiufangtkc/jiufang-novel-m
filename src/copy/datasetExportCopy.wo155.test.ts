import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RELEASE_NOTES } from '../data/whatsNew';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import { APP_VERSION } from './aboutCopy';
import {
  DATASET_EXPORT_BUTTON,
  DATASET_EXPORT_HINT,
  DATASET_FORMAT_WIKI,
  DATASET_FORMAT_WORD,
  DATASET_FORMAT_XLSX,
  DATASET_UNTITLED_CARD,
  DATASET_XLSX_COLUMNS,
  DATASET_XLSX_FALLBACK_SHEET,
  DATASET_XLSX_TOO_LONG,
} from './datasetExportCopy';

/**
 * WO-155：資料集 Excel 新增用字（暫定，待介面文案確認）逐字鎖死。
 * 簡體字檢查沿用 WO-153／WO-154 的做法；「准」「只」「表」是繁體也常用，不列入。
 */

const SIMPLIFIED_CHARS = '这个们还开关说么为见后从两乐书页应当发会来对样储时间转导选项设显击钮档传该尝状态栏载录运种单务总带给组决项范围类别资';
const CHINA_TERMS = ['软件', '默认', '视频', '内存', '缓存', '信息', '文件夹', '导出', '数据集'];
const AI_TONE = ['系統已成功', '旨在', '賦能', '值得一提', '不僅', '！', '!', '——', '—', '😀', '✨'];

function everyNewText(): string[] {
  return [
    DATASET_EXPORT_HINT,
    DATASET_FORMAT_XLSX,
    ...Object.values(DATASET_XLSX_COLUMNS),
    DATASET_XLSX_FALLBACK_SHEET,
    DATASET_XLSX_TOO_LONG,
    RELEASE_NOTES[1]!.items.join(''),
  ];
}

describe('WO-155 資料集 Excel 用字（逐字鎖死）', () => {
  it('選單與說明', () => {
    expect(DATASET_EXPORT_BUTTON).toBe('匯出資料集');
    expect(DATASET_EXPORT_HINT).toBe('可把角色、世界觀等卡片匯出成 Word、網頁，或匯出成 Excel 方便給人檢閱。');
    expect(DATASET_FORMAT_WORD).toBe('Word');
    expect(DATASET_FORMAT_WIKI).toBe('網頁（Wiki）');
    expect(DATASET_FORMAT_XLSX).toBe('Excel');
  });

  it('工作表欄名、後備工作表名、超長提示、沒有標題的卡', () => {
    expect(DATASET_XLSX_COLUMNS).toEqual({
      level: '層級',
      parent: '上層卡',
      title: '標題',
      content: '內容',
      storyTime: '故事時間',
      storyOrder: '故事順序',
      chapter: '出現章節',
      color: '顏色',
    });
    expect(DATASET_XLSX_FALLBACK_SHEET).toBe('分類');
    expect(DATASET_XLSX_TOO_LONG).toBe('……（內容太長，後面沒有放進來）');
    expect(DATASET_UNTITLED_CARD).toBe('（沒有標題的卡片）');
  });

  it('新增用字都是臺灣繁體中文：沒有簡體字、中國用語、AI 腔', () => {
    for (const text of everyNewText()) {
      for (const char of SIMPLIFIED_CHARS) expect(text.includes(char), `「${text}」含簡體字「${char}」`).toBe(false);
      for (const word of CHINA_TERMS) expect(text.includes(word), `「${text}」含中國用語「${word}」`).toBe(false);
      for (const tone of AI_TONE) expect(text.includes(tone), `「${text}」含「${tone}」`).toBe(false);
    }
  });
});

describe('WO-155 版號與改版說明', () => {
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

  it('fflate 是直接依賴', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies['fflate']).toBeDefined();
  });

  it('改版說明第二筆是 0.19.0（WO-156 起），0.18.0 接在後面且逐字未動', () => {
    expect(RELEASE_NOTES[1]).toEqual({
      version: '0.19.0',
      items: [
        '匯出資料集現在可以改選「Excel」：會得到一個試算表，一個分類一張工作表，每張卡一列，方便給人檢閱。原來的 Word 和網頁匯出還在，用法不變。',
      ],
    });
    expect(RELEASE_NOTES[2]).toEqual({
      version: '0.18.0',
      items: [
        '匯出資料集現在可以改選「網頁（Wiki）」：會得到一個能離線打開的網頁，左邊是分類目錄，點卡片就能看完整內容，也有搜尋和時間線。原來的 Word 匯出還在，用法不變。',
      ],
    });
    expect(RELEASE_NOTES[3]?.version).toBe('0.17.0');
  });
});
