import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { fakeBookNodes } from './testing/wo103FakeBook';
import {
  DELETED_CARD_TITLE,
  DELETED_CHILD_TITLE,
  HIDDEN_CARD_TITLE,
  datasetFixtureSource,
} from './testing/wo153DatasetFixture';
import { planDatasetExport, type DatasetPlan } from './datasetExport';
import { XLSX_CELL_LIMIT, datasetXlsxBytes, xlsxCleanText, xlsxCellText, xlsxPlainText, xlsxSheetNames } from './datasetXlsx';

/**
 * WO-155：資料集 Excel 產生器。全部是程式組出的範例資料，不碰真稿或 .db。
 * 沒有 DOMParser，所以 XML 良構用下面一個小檢查器驗證（標籤成對、實體合法、沒有不合法字元）。
 */

const NOW = new Date(2026, 11, 4, 19, 30);

function fixturePlan(scope: 'all' | 'selected' = 'all', selected?: Set<string>): DatasetPlan {
  return planDatasetExport({
    bookTitle: '霧港範例',
    source: datasetFixtureSource(),
    nodes: fakeBookNodes(),
    scope,
    selected,
  });
}

/** 簡易良構檢查：標籤成對、實體合法、沒有 XML 1.0 不允許的字元。 */
function assertWellFormed(xml: string): void {
  // eslint-disable-next-line no-control-regex
  expect(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/.test(xml)).toBe(false);
  expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(xml)).toBe(false);
  const body = xml.replace(/^<\?xml[^>]*\?>\s*/, '');
  const stack: string[] = [];
  let pos = 0;
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<&]*(?:&(?:amp|lt|gt|quot|apos|#\d+);[^"<&]*)*")*)\s*(\/?)>/gy;
  while (pos < body.length) {
    if (body[pos] === '<') {
      tag.lastIndex = pos;
      const m = tag.exec(body);
      expect(m, `位置 ${pos} 的標籤不良構：${body.slice(pos, pos + 60)}`).not.toBeNull();
      if (m![1] === '/') expect(stack.pop()).toBe(m![2]);
      else if (m![4] !== '/') stack.push(m![2]!);
      pos = tag.lastIndex;
    } else {
      const next = body.indexOf('<', pos);
      const chunk = body.slice(pos, next === -1 ? undefined : next);
      expect(/&(?!(?:amp|lt|gt|quot|apos|#\d+);)/.test(chunk), `裸的 & 在文字裡：${chunk.slice(0, 40)}`).toBe(false);
      pos = next === -1 ? body.length : next;
    }
  }
  expect(stack).toEqual([]);
}

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

interface Parsed {
  files: Record<string, string>;
  sharedStrings: string[];
  sheetNames: string[];
  /** 每張工作表：列 → 欄字母 → { s 樣式, t 型別, v 值（字串格已換成文字） }。 */
  sheets: Array<Array<Record<string, { s: number; t: string; v: string }>>>;
  fills: string[];
  /** cellXfs：每個樣式的 fillId、fontId、是否換行。 */
  xfs: Array<{ fillId: number; fontId: number; wrap: boolean }>;
  fonts: string[];
}

function parseXlsx(bytes: Uint8Array): Parsed {
  const raw = unzipSync(bytes);
  const files: Record<string, string> = {};
  for (const [name, data] of Object.entries(raw)) files[name] = strFromU8(data);
  for (const [name, xml] of Object.entries(files)) {
    assertWellFormed(xml);
    expect(name.endsWith('.xml') || name.endsWith('.rels')).toBe(true);
  }
  const sharedStrings = [...files['xl/sharedStrings.xml']!.matchAll(/<si><t xml:space="preserve">([\s\S]*?)<\/t><\/si>/g)].map((m) =>
    unescapeXml(m[1]!),
  );
  const sheetNames = [...files['xl/workbook.xml']!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => unescapeXml(m[1]!));
  const sheets = sheetNames.map((_, i) => {
    const xml = files[`xl/worksheets/sheet${i + 1}.xml`]!;
    return [...xml.matchAll(/<row r="\d+">([\s\S]*?)<\/row>/g)].map((row) => {
      const cells: Record<string, { s: number; t: string; v: string }> = {};
      for (const c of row[1]!.matchAll(/<c r="([A-Z]+)\d+" s="(\d+)"(?: t="(\w+)")?><v>([^<]*)<\/v><\/c>/g)) {
        const t = c[3] ?? 'n';
        cells[c[1]!] = { s: Number(c[2]), t, v: t === 's' ? sharedStrings[Number(c[4])]! : c[4]! };
      }
      return cells;
    });
  });
  const styles = files['xl/styles.xml']!;
  const fills = [...styles.match(/<fills[^>]*>([\s\S]*?)<\/fills>/)![1]!.matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map((m) => m[1]!);
  const fonts = [...styles.match(/<fonts[^>]*>([\s\S]*?)<\/fonts>/)![1]!.matchAll(/<font>([\s\S]*?)<\/font>/g)].map((m) => m[1]!);
  const xfs = [...styles.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)![1]!.matchAll(/<xf [^>]*fontId="(\d+)" fillId="(\d+)"[^>]*>([\s\S]*?)<\/xf>/g)].map(
    (m) => ({ fontId: Number(m[1]), fillId: Number(m[2]), wrap: m[3]!.includes('wrapText="1"') }),
  );
  return { files, sharedStrings, sheetNames, sheets, fills, xfs, fonts };
}

const fixture = () => parseXlsx(datasetXlsxBytes(fixturePlan(), NOW));
const headerOf = (p: Parsed, sheet: number) => Object.values(p.sheets[sheet]![0]!).map((c) => c.v);
const rowOf = (p: Parsed, sheet: number, title: string) => {
  const row = p.sheets[sheet]!.find((r) => r['C']?.v === title);
  expect(row, `找不到標題「${title}」的列`).toBeDefined();
  return row!;
};

describe('WO-155 xlsx：檔案結構', () => {
  it('必要檔都在，工作表數、名稱、順序對；空分類與 ai_chat 不出現，自訂分類「靈感」出現', () => {
    const p = fixture();
    for (const name of [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/sharedStrings.xml',
      'xl/worksheets/sheet1.xml',
    ]) {
      expect(Object.keys(p.files), name).toContain(name);
    }
    expect(p.sheetNames).toEqual(['本書綱要', '角色', '世界觀', '時間軸', '靈感']);
    expect(Object.keys(p.files).filter((n) => n.startsWith('xl/worksheets/'))).toHaveLength(5);
  });

  it('最近刪除與隱藏分類的卡不在任何 XML 裡', () => {
    const p = fixture();
    const all = Object.values(p.files).join('\n');
    for (const title of [HIDDEN_CARD_TITLE, DELETED_CARD_TITLE, DELETED_CHILD_TITLE, '不該出現的對話', '已經刪掉的內容']) {
      expect(all.includes(title), title).toBe(false);
    }
  });

  it('不含公式、超連結、外部連結，也沒有任何網址（不連外網）', () => {
    const all = Object.values(fixture().files).join('\n');
    expect(all).not.toMatch(/<f[ >]|<hyperlink|externalLink|TargetMode="External"/);
    // 命名空間網址是 XML 識別字串，不是連線；其餘不得出現 http。
    const withoutNs = all.replace(/(?:xmlns(?::\w+)?|Type)="http[^"]*"/g, '');
    expect(withoutNs).not.toMatch(/https?:\/\//);
  });

  it('core.xml 只有書名與建立時間，沒有作者', () => {
    const core = fixture().files['docProps/core.xml']!;
    expect(core).toContain('<dc:title>霧港範例</dc:title>');
    expect(core).not.toMatch(/creator|lastModifiedBy/);
  });
});

describe('WO-155 xlsx：欄位與凍結', () => {
  it('一般分類 5 欄、時間軸 8 欄，順序照工單', () => {
    const p = fixture();
    expect(headerOf(p, 1)).toEqual(['層級', '上層卡', '標題', '內容', '顏色']);
    expect(headerOf(p, 3)).toEqual(['層級', '上層卡', '標題', '內容', '故事時間', '故事順序', '出現章節', '顏色']);
    expect(headerOf(p, 4)).toHaveLength(5);
  });

  it('欄名粗體；第一列凍結', () => {
    const p = fixture();
    const headerStyle = Object.values(p.sheets[1]![0]!)[0]!.s;
    expect(p.fonts[p.xfs[headerStyle]!.fontId]).toContain('<b/>');
    for (let i = 1; i <= 5; i += 1) {
      expect(p.files[`xl/worksheets/sheet${i}.xml`]).toMatch(/<pane [^>]*ySplit="1"[^>]*state="frozen"\/>/);
    }
  });
});

describe('WO-155 xlsx：層級與上層卡', () => {
  it('三層卡的層級是 1、2、3（數值格）；子卡的上層卡是母卡標題；最上層空；標題不縮排', () => {
    const p = fixture();
    const parent = rowOf(p, 1, '沈雨晴');
    const child = rowOf(p, 1, '隨身物品');
    const grand = rowOf(p, 1, '哨子');
    expect([parent['A']!.v, child['A']!.v, grand['A']!.v]).toEqual(['1', '2', '3']);
    expect(parent['A']!.t).toBe('n');
    expect(parent['B']).toBeUndefined();
    expect(child['B']!.v).toBe('沈雨晴');
    expect(grand['B']!.v).toBe('隨身物品');
    for (const row of [parent, child, grand]) expect(row['C']!.v).toBe(row['C']!.v.trimStart());
  });

  it('空白標題的卡用後備字；順序是母卡在前、子卡緊接其後', () => {
    const p = fixture();
    const titles = p.sheets[1]!.slice(1).map((r) => r['C']!.v);
    expect(titles).toEqual(['沈雨晴', '隨身物品', '哨子', '（沒有標題的卡片）', '陳舟']);
  });
});

describe('WO-155 xlsx：顏色', () => {
  it('非預設色：寫色碼、套 solid fill 為該色、字色可讀；預設色留空且沒有 fill；其他欄沒有 fill', () => {
    const p = fixture();
    const red = rowOf(p, 1, '沈雨晴');
    expect(red['E']!.v).toBe('#ff0000');
    const xf = p.xfs[red['E']!.s]!;
    expect(p.fills[xf.fillId]).toContain('patternType="solid"');
    expect(p.fills[xf.fillId]).toContain('rgb="FFFF0000"');
    // 紅底：白字對比 4.0、黑字對比 5.25，選黑字（fontId 2）
    expect(p.fonts[xf.fontId]).toContain('FF000000');
    for (const col of ['A', 'B', 'C', 'D']) {
      const cell = red[col];
      if (cell) expect(p.xfs[cell.s]!.fillId, col).toBe(0);
    }
    const plain = rowOf(p, 1, '陳舟');
    expect(plain['E']).toBeUndefined();
    expect(Object.values(plain).every((c) => p.xfs[c.s]!.fillId === 0)).toBe(true);
  });

  it('深色底用白字', () => {
    const plan = fixturePlan();
    plan.sections[1]!.cards[0]!.color = '#102030';
    const p = parseXlsx(datasetXlsxBytes(plan, NOW));
    const cell = rowOf(p, 1, '沈雨晴')['E']!;
    expect(p.fonts[p.xfs[cell.s]!.fontId]).toContain('FFFFFFFF');
    expect(p.fills[p.xfs[cell.s]!.fillId]).toContain('FF102030');
  });
});

describe('WO-155 xlsx：內容純文字', () => {
  const plain = (s: string) => xlsxPlainText(s);

  it('沒有標記的內容逐字相同（只正規化換行）', () => {
    expect(plain('')).toBe('');
    expect(plain('一行')).toBe('一行');
    expect(plain('\n\n甲\n\n\n乙\n\n')).toBe('\n\n甲\n\n\n乙\n\n');
    expect(plain('甲\r\n乙\r丙')).toBe('甲\n乙\n丙');
    expect(plain('　　全形縮排\n  半形縮排')).toBe('　　全形縮排\n  半形縮排');
  });

  it('粗體、斜體、刪除線、行內程式碼拿掉標記；跳脫的 * 留下', () => {
    expect(plain('**說話很輕**，*慢慢*走，~~刪~~，`碼`')).toBe('說話很輕，慢慢走，刪，碼');
    expect(plain('一\\*二')).toBe('一*二');
  });

  it('小標題只留文字，自成一行；空行數與原文相同', () => {
    expect(plain('# 地理\n霧港位於北岸。\n\n\n結尾')).toBe('地理\n霧港位於北岸。\n\n\n結尾');
    expect(plain('**甲**\n')).toBe('甲\n');
    expect(plain('\n\n**甲**')).toBe('\n\n甲');
  });

  it('清單：無序「• 」、有序照起始編號、巢狀多兩格、工作項目 ☐／☑', () => {
    expect(plain('- 燈塔\n- 碼頭')).toBe('• 燈塔\n• 碼頭');
    expect(plain('3. 甲\n4. 乙')).toBe('3. 甲\n4. 乙');
    expect(plain('- 外\n  - 內\n    - 更內')).toBe('• 外\n  • 內\n    • 更內');
    expect(plain('- [ ] 待辦\n- [x] 完成')).toBe('☐ 待辦\n☑ 完成');
    expect(plain('- **粗**項目')).toBe('• 粗項目');
  });

  it('fixture 的世界觀卡：小標題、兩份清單、中間段落', () => {
    expect(plain('# 地理\n霧港位於北岸。\n\n- 燈塔\n- 碼頭\n\n1. 甲\n2. 乙\n\n中間一段\n\n1. 丙')).toBe(
      '地理\n霧港位於北岸。\n\n• 燈塔\n• 碼頭\n\n1. 甲\n2. 乙\n\n中間一段\n\n1. 丙',
    );
  });

  it('清單項目內的段落空行照原文數量保留（空行本身是空字串）；沒有空行時輸出不變', () => {
    expect(plain('- 路線\n\n  轉乘說明\n- 裝備')).toBe('• 路線\n\n  轉乘說明\n• 裝備');
    expect(plain('1. 路線\n\n   轉乘說明\n2. 裝備')).toBe('1. 路線\n\n  轉乘說明\n2. 裝備');
    expect(plain('- 路線\n\n\n  轉乘說明\n- 裝備')).toBe('• 路線\n\n\n  轉乘說明\n• 裝備');
    expect(plain('- 甲\n- 乙\n\n  乙二')).toBe('• 甲\n• 乙\n\n  乙二');
    // 對照：沒有空行（只是項目內換行）
    expect(plain('- 路線\n  轉乘說明\n- 裝備')).toBe('• 路線\n  轉乘說明\n• 裝備');
    expect(plain('- 路線\n  轉乘說明\n- 裝備').includes('\n\n')).toBe(false);
  });

  it('圖片語法原樣留下（含夾在文字中間）、HTML 與表格原樣當純文字、引用只留文字', () => {
    expect(plain('![船](a.png)')).toBe('![船](a.png)');
    expect(plain('看**這張**![地圖](map.png)再走')).toBe('看這張![地圖](map.png)再走');
    expect(plain('- 圖：![地圖](map.png)')).toBe('• 圖：![地圖](map.png)');
    expect(plain('<b>不處理</b>')).toBe('<b>不處理</b>');
    expect(plain('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(plain('> 引用的字')).toBe('引用的字');
  });

  it('作者排的行首空白在有標記的段落裡也保留', () => {
    expect(plain('**甲**\n　　乙\n  丙')).toBe('甲\n　　乙\n  丙');
  });

  it('內容格設自動換行、垂直置頂', () => {
    const p = fixture();
    const cell = rowOf(p, 2, '霧港')['D']!;
    expect(p.xfs[cell.s]!.wrap).toBe(true);
    expect(p.files['xl/styles.xml']).toContain('vertical="top" wrapText="1"');
    expect(cell.v).toContain('• 燈塔');
    expect(cell.v.startsWith('地理\n')).toBe(true);
  });
});

describe('WO-155 xlsx：時間軸', () => {
  it('故事時間、故事順序（數值格）、出現章節寫對；未連章、失效章留空；不出現內部章節代號', () => {
    const p = fixture();
    const first = rowOf(p, 3, '燈塔熄滅');
    expect(first['E']!.v).toBe('十年前・冬');
    expect(first['F']).toMatchObject({ t: 'n', v: '1' });
    expect(first['G']!.v).not.toBe('');
    const second = rowOf(p, 3, '重逢');
    expect(second['E']).toBeUndefined();
    expect(second['F']).toBeUndefined();
    expect(second['G']).toBeUndefined();
    const all = Object.values(p.files).join('\n');
    expect(all).not.toContain('gone-chapter');
    expect(p.sharedStrings).not.toContain('尚未填寫');
  });
});

describe('WO-155 xlsx：工作表名稱', () => {
  it('移除不合法符號、去頭尾單引號與空白', () => {
    expect(xlsxSheetNames(['a/b?c', "'引號'", '  空白  ', '[x]:*\\y'])).toEqual(['abc', '引號', '空白', 'xy']);
  });

  it('最多 31 個字元，不切斷代理對', () => {
    const long = '長'.repeat(40);
    expect(xlsxSheetNames([long])[0]!.length).toBe(31);
    const emoji = '😀'.repeat(20);
    const [name] = xlsxSheetNames([emoji]);
    expect(name!.length).toBeLessThanOrEqual(31);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(name!)).toBe(false);
  });

  it('清完同名（不分大小寫）加（2）（3），加完仍不超過 31 字元', () => {
    expect(xlsxSheetNames(['角色', '角色', '角色'])).toEqual(['角色', '角色（2）', '角色（3）']);
    expect(xlsxSheetNames(['Ab', 'aB', 'a/b'])).toEqual(['Ab', 'aB（2）', 'ab（3）']);
    const long = '長'.repeat(31);
    const names = xlsxSheetNames([long, long]);
    expect(names[1]!.length).toBeLessThanOrEqual(31);
    expect(names[1]!.endsWith('（2）')).toBe(true);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(2);
  });

  it('History 是保留字；清完是空的用「分類」', () => {
    expect(xlsxSheetNames(['History', 'history'])).toEqual(['History（2）', 'history（3）']);
    expect(xlsxSheetNames(['///', '???'])).toEqual(['分類', '分類（2）']);
  });
});

describe('WO-155 xlsx：跳脫、控制字元、長度', () => {
  function oddPlan(): DatasetPlan {
    const plan = fixturePlan('selected', new Set(['summary']));
    const card = plan.sections[0]!.cards[0]!;
    card.title = '<script>alert("x")</script> & \'q\'';
    card.content = '=SUM(A1)\n+1\n-2\n@x\n控制\u0001字元\u000B與\u0000空字元￿。\n<script>&"\'';
    plan.sections[0]!.categoryName = 'A&B<C>';
    plan.bookTitle = '書名<&>';
    return plan;
  }

  it('XML 仍良構；公式文字存成字串格；特殊字元跳脫後讀回原樣', () => {
    const p = parseXlsx(datasetXlsxBytes(oddPlan(), NOW));
    expect(p.sheetNames).toEqual(['A&B<C>']);
    const row = p.sheets[0]![1]!;
    expect(row['C']!.v).toBe('<script>alert("x")</script> & \'q\'');
    expect(row['D']!.t).toBe('s');
    expect(row['D']!.v).toBe('=SUM(A1)\n+1\n-2\n@x\n控制字元與空字元。\n<script>&"\'');
    expect(p.files['xl/worksheets/sheet1.xml']).not.toContain('<f>');
    expect(p.files['xl/sharedStrings.xml']).not.toContain('<script>');
    expect(p.files['docProps/core.xml']).toContain('書名&lt;&amp;&gt;');
  });

  it('xlsxCleanText：控制字元、孤立代理字元、換行', () => {
    expect(xlsxCleanText('a\u0001b\u0008c\u000Bd\u000Ce\u000Ef\u001Fg￾h')).toBe('abcdefgh');
    expect(xlsxCleanText('一\uD800二\uDC00三😀')).toBe('一二三😀');
    expect(xlsxCleanText('a\tb\r\nc\rd')).toBe('a\tb\nc\nd');
  });

  it('超過 32,767 字：截到上限內並加說明', () => {
    const long = xlsxCellText('字'.repeat(40000));
    expect(long.length).toBe(XLSX_CELL_LIMIT);
    expect(long.endsWith('……（內容太長，後面沒有放進來）')).toBe(true);
    expect(xlsxCellText('短')).toBe('短');
    const edge = xlsxCellText('😀'.repeat(20000));
    expect(edge.length).toBeLessThanOrEqual(XLSX_CELL_LIMIT);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(edge)).toBe(false);
  });

  it('前後空白與換行用 xml:space="preserve" 保留', () => {
    const plan = fixturePlan('selected', new Set(['summary']));
    plan.sections[0]!.cards[0]!.content = '  前有空白\n\n後有空白  \n';
    const p = parseXlsx(datasetXlsxBytes(plan, NOW));
    expect(p.sheets[0]![1]!['D']!.v).toBe('  前有空白\n\n後有空白  \n');
  });
});
