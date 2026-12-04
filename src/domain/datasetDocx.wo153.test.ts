import { describe, expect, it } from 'vitest';
import { datasetDocxBytes } from './datasetDocx';
import { planDatasetExport, type DatasetPlan } from './datasetExport';
import { docxParagraphs, fakeBookNodes, unzip } from './testing/wo103FakeBook';
import {
  DATASET_BOOK_TITLE,
  DELETED_CARD_TITLE,
  HIDDEN_CARD_TITLE,
  datasetFixtureCards,
  datasetFixtureSource,
} from './testing/wo153DatasetFixture';
import { xmlSafeText } from './docxExport';

/**
 * WO-153：實際產生資料集 .docx，解壓讀 word/document.xml 核對（不是 mock）。
 * 全部是程式組出的範例，不碰真稿或 .db。
 */

const NOW = new Date(2026, 11, 4, 14, 1);

function planOf(scope: 'all' | 'selected' = 'all', selected?: string[], cards = datasetFixtureCards()): DatasetPlan {
  return planDatasetExport({
    bookTitle: DATASET_BOOK_TITLE,
    source: datasetFixtureSource(cards),
    nodes: fakeBookNodes(),
    scope,
    selected: selected ? new Set(selected) : undefined,
  });
}

async function open(plan: DatasetPlan) {
  const files = unzip(await datasetDocxBytes(plan, NOW));
  const text = (name: string) => new TextDecoder().decode(files.get(name)!);
  const documentXml = text('word/document.xml');
  return { files, documentXml, numberingXml: text('word/numbering.xml'), paragraphs: docxParagraphs(documentXml), rels: files.has('word/_rels/document.xml.rels') ? text('word/_rels/document.xml.rels') : '' };
}

/** 單張卡片（放在「靈感」分類）只看內容轉寫的結果。 */
async function paragraphsOfContent(content: string) {
  const cards = datasetFixtureCards().filter((item) => item.id === 'in-1').map((item) => ({ ...item, content }));
  const { paragraphs, documentXml, rels, numberingXml } = await open(planOf('selected', ['custom_a1b2c3d4'], cards));
  // 前面是：書名、資料集、日期、空段、分類大標題、卡名
  return { body: paragraphs.slice(6), paragraphs, documentXml, rels, numberingXml };
}

const BOLD = /<w:b(?: w:val="(?:true|1|on)")?\/>/;
const ITALIC = /<w:i(?: w:val="(?:true|1|on)")?\/>/;
const sizeOf = (xml: string) => /<w:sz w:val="(\d+)"\/>/.exec(xml)?.[1];

describe('WO-153 資料集 Word：版面', () => {
  it('開頭是書名、「資料集」、匯出日期、一個空段落；第一個分類不分頁，之後每個分類另起一頁', async () => {
    const { paragraphs } = await open(planOf());
    expect(paragraphs.slice(0, 5).map((p) => p.text)).toEqual([DATASET_BOOK_TITLE, '資料集', '2026年12月4日', '', '本書綱要']);
    expect(paragraphs.slice(0, 5).some((p) => p.pageBreakBefore)).toBe(false);
    const headingTexts = ['本書綱要', '角色', '世界觀', '時間軸', '靈感'];
    const heads = paragraphs.filter((p) => headingTexts.includes(p.text) && BOLD.test(p.xml) && sizeOf(p.xml) === '32');
    expect(heads.map((p) => p.text)).toEqual(headingTexts);
    expect(heads.map((p) => p.pageBreakBefore)).toEqual([false, true, true, true, true]);
    // 沒有卡的「空分類」不出大標題；不用 w:br 硬分頁
    expect(paragraphs.some((p) => p.text === '空分類')).toBe(false);
  });

  it('卡名加粗 12 點，內容不加粗 12 點；分類大標題加粗 16 點；全部是新細明體、單倍行距、靠左，沒有標題樣式', async () => {
    const { paragraphs, documentXml } = await open(planOf());
    const title = paragraphs.find((p) => p.text === '沈雨晴')!;
    expect(title.xml).toMatch(BOLD);
    expect(sizeOf(title.xml)).toBe('24');
    const body = paragraphs.find((p) => p.text === '黃銅哨子')!;
    expect(body.xml).not.toMatch(BOLD);
    expect(sizeOf(body.xml)).toBe('24');
    for (const p of paragraphs) {
      expect(p.xml).toContain('PMingLiU');
      expect(p.xml).toContain('w:line="240"');
      expect(p.xml).toContain('w:lineRule="auto"');
      expect(p.xml).toContain('w:jc w:val="left"');
    }
    expect(documentXml).not.toMatch(/w:pStyle w:val="(?:Heading|標題)/);
    expect(documentXml).not.toContain('<w:br w:type="page"/>');
    // A4 直式、四周 1440
    expect(documentXml).toContain('w:w="11906"');
    expect(documentXml).toContain('w:h="16838"');
    expect(documentXml).toMatch(/w:top="1440"[^>]*w:right="1440"[^>]*w:bottom="1440"[^>]*w:left="1440"/);
  });

  it('子卡每層往右縮 425 twip（孫卡 850）；補充行與正文跟所屬卡名同一層；根卡沒有縮排', async () => {
    const { paragraphs } = await open(planOf('selected', ['character']));
    const byText = (text: string) => paragraphs.find((p) => p.text === text)!;
    expect(byText('沈雨晴').xml).not.toContain('<w:ind');
    expect(byText('隨身物品').xml).toContain('w:left="425"');
    expect(byText('黃銅哨子').xml).toContain('w:left="425"');
    expect(byText('哨子').xml).toContain('w:left="850"');
    expect(byText('刻著舊港編號。').xml).toContain('w:left="850"');
    expect(byText('陳舟').xml).not.toContain('<w:ind');
  });

  it('卡與卡之間一個空段落；分類最後一張卡後面不多空段；空內容的卡不產生內容段', async () => {
    const { paragraphs } = await open(planOf('selected', ['character']));
    const texts = paragraphs.slice(4).map((p) => p.text);
    expect(texts).toEqual([
      '角色',
      '沈雨晴',
      '燈塔守夫之女。',
      '',
      '說話很輕，習慣在霧裡數步數。',
      '',
      '隨身物品',
      '黃銅哨子',
      '',
      '哨子',
      '刻著舊港編號。',
      '',
      '（沒有標題的卡片）',
      // 空標題卡沒有內容：直接接下一張卡前的空段落
      '',
      '陳舟',
      '碼頭的舵手。',
    ]);
  });

  it('時間軸補充行接在卡名之後、正文之前，不加粗；失效章與空值不寫、不印內部代號', async () => {
    const { paragraphs, documentXml } = await open(planOf('selected', ['timeline']));
    const texts = paragraphs.slice(5).map((p) => p.text);
    expect(texts).toEqual([
      '燈塔熄滅',
      '故事時間：十年前・冬',
      '出現在哪一章：第一章　燈號',
      '故事裡第 1 件',
      '那一夜沒有光。',
      '',
      '重逢',
    ]);
    expect(paragraphs.find((p) => p.text === '故事時間：十年前・冬')!.xml).not.toMatch(BOLD);
    expect(documentXml).not.toContain('gone-chapter');
  });

  it('隱藏分類、最近刪除、顏色、內部代號、未知欄位都不會寫進 document.xml', async () => {
    const cards = datasetFixtureCards().map((item) => (item.id === 'ch-3' ? { ...item, extraColumns: { secret: '不該出現的欄位' } } : item));
    const { documentXml, files } = await open(planOf('all', undefined, cards));
    for (const leak of [HIDDEN_CARD_TITLE, '不該出現的對話', DELETED_CARD_TITLE, '不該出現的欄位', 'ch-1aa', 'custom_', 'gone-chapter']) {
      expect(documentXml).not.toContain(leak);
    }
    expect(documentXml.toUpperCase()).not.toContain('FF0000');
    expect(documentXml.toUpperCase()).not.toContain('3C3F41');
    // 沒有嵌入字型或圖片
    expect([...files.keys()].filter((name) => /media|fonts/.test(name))).toEqual([]);
  });

  it('是完整可開啟的 docx 結構', async () => {
    const { files } = await open(planOf());
    expect([...files.keys()]).toEqual(
      expect.arrayContaining(['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml']),
    );
  });

  it('書名是空白時用既有的後備書名', async () => {
    const plan = { ...planOf(), bookTitle: '   ' };
    const { paragraphs } = await open(plan);
    expect(paragraphs[0]!.text).toBe('未命名稿子');
  });
});

describe('WO-153 資料集 Word：xmlSafeText 與原字保留', () => {
  it('擋下會破壞 Word 的不合法控制字元；全形空格、連續半形空格、換行、表情符號保留（沒有標記的內容逐字按行）', async () => {
    expect(xmlSafeText('甲\u0001乙\u0008丙￾')).toBe('甲乙丙');
    expect(xmlSafeText('　　全形空格  兩個半形\n換行😀👩‍💻🇹🇼')).toBe('　　全形空格  兩個半形\n換行😀👩‍💻🇹🇼');
    const { body, documentXml } = await paragraphsOfContent('　　開頭全形空格😀\u0001結尾\n\n\n兩個半形  之間\n最後一行');
    expect(body.map((p) => p.text)).toEqual(['　　開頭全形空格😀結尾', '', '', '兩個半形  之間', '最後一行']);
    // 控制字元沒有進檔；文字區段保留空白
    expect(documentXml).not.toContain('\u0001');
    expect(documentXml).toContain('xml:space="preserve"');
  });

  it('卡名裡的不合法控制字元也會被擋下', async () => {
    const plan = planOf();
    plan.sections[0]!.cards[0]!.title = '壞\u0002字元標題';
    const { paragraphs, documentXml } = await open(plan);
    expect(paragraphs.some((p) => p.text === '壞字元標題')).toBe(true);
    expect(documentXml).not.toContain('\u0002');
  });

  it('沒有任何標記的內容：一行一段、空行也是一段、首尾空行保留、CRLF 當成換行', async () => {
    const { body } = await paragraphsOfContent('\n前面有空行\r\n第二行\n\n');
    expect(body.map((p) => p.text)).toEqual(['', '前面有空行', '第二行', '', '']);
  });

  it('內容是空字串時不產生任何內容段落，也不插入「這張卡片還沒有內容。」', async () => {
    const { body, documentXml } = await paragraphsOfContent('');
    expect(body).toEqual([]);
    expect(documentXml).not.toContain('這張卡片還沒有內容');
  });
});

describe('WO-153 資料集 Word：決-2 常用標記轉寫', () => {
  it('粗體：可見文字還在、不留 **，並套用粗體樣式；沒標粗體的字不加粗', async () => {
    const { body } = await paragraphsOfContent('前面**很重要**後面');
    expect(body).toHaveLength(1);
    expect(body[0]!.text).toBe('前面很重要後面');
    expect(body[0]!.text).not.toContain('*');
    const runs = [...body[0]!.xml.matchAll(/<w:r>[\s\S]*?<\/w:r>/g)].map((m) => m[0]);
    const boldRuns = runs.filter((xml) => BOLD.test(xml));
    expect(boldRuns).toHaveLength(1);
    expect(boldRuns[0]).toContain('很重要');
  });

  it('斜體與粗斜體：套用對應樣式、不留 * 與 _', async () => {
    const { body } = await paragraphsOfContent('*斜*、_也斜_、***粗斜***');
    expect(body.map((p) => p.text)).toEqual(['斜、也斜、粗斜']);
    const runs = [...body[0]!.xml.matchAll(/<w:r>[\s\S]*?<\/w:r>/g)].map((m) => m[0]);
    expect(runs.filter((xml) => ITALIC.test(xml) && !BOLD.test(xml)).length).toBeGreaterThanOrEqual(2);
    expect(runs.some((xml) => ITALIC.test(xml) && BOLD.test(xml) && xml.includes('粗斜'))).toBe(true);
  });

  it('小標題：留下標題文字並加粗，不留 #，不升成分類大標題、不分頁', async () => {
    const { body } = await paragraphsOfContent('# 大標\n內文一行\n\n### 小標');
    expect(body.map((p) => p.text)).toEqual(['大標', '內文一行', '', '小標']);
    expect(body[0]!.xml).toMatch(BOLD);
    expect(sizeOf(body[0]!.xml)).toBe('24');
    expect(body[0]!.pageBreakBefore).toBe(false);
    expect(body[1]!.xml).not.toMatch(BOLD);
    expect(body[3]!.xml).toMatch(BOLD);
  });

  it('清單：無序與有序都轉成 Word 清單段落（有編號屬性），不留 - 與 1.；不同清單各自重新編號', async () => {
    const { body, documentXml } = await paragraphsOfContent('- 燈塔\n- 碼頭\n\n1. 甲\n2. 乙\n\n中間一段\n\n1. 丙');
    expect(body.map((p) => p.text)).toEqual(['燈塔', '碼頭', '', '甲', '乙', '', '中間一段', '', '丙']);
    const numId = (xml: string) => /<w:numId w:val="(\d+)"\/>/.exec(xml)?.[1];
    const listed = body.filter((p) => p.xml.includes('<w:numPr>'));
    expect(listed.map((p) => p.text)).toEqual(['燈塔', '碼頭', '甲', '乙', '丙']);
    const ids = listed.map((p) => numId(p.xml));
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).toBe(ids[3]);
    expect(ids[0]).not.toBe(ids[2]);
    // 兩份有序清單不共用編號，第二份才會從 1 重新開始
    expect(ids[4]).not.toBe(ids[2]);
    expect(documentXml).not.toMatch(/<w:t[^>]*>\s*(?:-|\d+\.)\s/);
  });

  it('巢狀清單：子項目多一層縮排，文字都在', async () => {
    const { body } = await paragraphsOfContent('- 上層\n  - 下層一\n  - 下層二\n- 上層二');
    expect(body.map((p) => p.text)).toEqual(['上層', '下層一', '下層二', '上層二']);
    const left = (xml: string) => Number(/w:left="(\d+)"/.exec(xml)?.[1]);
    expect(left(body[1]!.xml)).toBeGreaterThan(left(body[0]!.xml));
  });

  it('工作項目用「☑／☐」純文字前綴，不做表單控制項', async () => {
    const { body, documentXml } = await paragraphsOfContent('- [x] 完成\n- [ ] 未完');
    expect(body.map((p) => p.text)).toEqual(['☑ 完成', '☐ 未完']);
    expect(documentXml).not.toContain('w:sdt');
  });

  it('段落與換行：空行保留成空段，單一換行成為兩段，不加首行縮排', async () => {
    const { body } = await paragraphsOfContent('**甲**\n乙\n\n\n丙');
    expect(body.map((p) => p.text)).toEqual(['甲', '乙', '', '', '丙']);
    for (const p of body) expect(p.xml).not.toMatch(/w:firstLine/);
  });

  it('連結：只留可見文字；安全網址（http／https／mailto）才做 Word 超連結，不安全的只留文字', async () => {
    const { body, rels, documentXml } = await paragraphsOfContent('[網站](https://example.com) 與 [壞連結](javascript:alert(1))');
    expect(body.map((p) => p.text)).toEqual(['網站 與 壞連結']);
    expect(documentXml.match(/<w:hyperlink/g)).toHaveLength(1);
    expect(rels).toContain('https://example.com');
    expect(rels).not.toContain('javascript');
    expect(documentXml).not.toContain('javascript');
  });

  it('圖片語法只出替代文字，不嵌圖', async () => {
    const { body, documentXml, rels } = await paragraphsOfContent('前面 ![一隻貓](cat.png) 後面');
    expect(body.map((p) => p.text)).toEqual(['前面 一隻貓 後面']);
    expect(documentXml).not.toContain('<w:drawing');
    expect(rels).not.toContain('cat.png');
  });

  it('表格、原始 HTML、程式碼區塊、刪除線：當純文字，保留原始標記，一行一段', async () => {
    const table = await paragraphsOfContent('| 甲 | 乙 |\n|---|---|\n| 1 | 2 |');
    expect(table.body.map((p) => p.text)).toEqual(['| 甲 | 乙 |', '|---|---|', '| 1 | 2 |']);
    const html = await paragraphsOfContent('<b>粗</b>文字');
    expect(html.body.map((p) => p.text).join('')).toContain('<b>粗</b>');
    expect(html.body[0]!.xml).not.toMatch(BOLD); // 沒有被當成粗體
    const code = await paragraphsOfContent('```\nlet a = 1;\n```');
    expect(code.body.map((p) => p.text)).toEqual(['```', 'let a = 1;', '```']);
    const del = await paragraphsOfContent('這是~~刪掉~~的字');
    expect(del.body.map((p) => p.text)).toEqual(['這是~~刪掉~~的字']);
  });

  it('標記旁邊的控制字元也會被擋下，且可見文字還在', async () => {
    const { body, documentXml } = await paragraphsOfContent('**粗\u0002體**');
    expect(body.map((p) => p.text)).toEqual(['粗體']);
    expect(documentXml).not.toContain('\u0002');
  });
});

describe('WO-153 返工 1：起始編號、清單空行、行首空白', () => {
  it('有序清單照作者寫的起始編號輸出（3. 4. 從 3 開始），不同清單各自起算', async () => {
    const { body, numberingXml, documentXml } = await paragraphsOfContent('3. 確認場景\n4. 交給編輯\n\n中間\n\n1. 另一份');
    expect(body.map((p) => p.text)).toEqual(['確認場景', '交給編輯', '', '中間', '', '另一份']);
    expect(numberingXml).toContain('<w:start w:val="3"/>');
    expect(numberingXml).toContain('<w:start w:val="1"/>');
    const ids = body.filter((p) => p.xml.includes('<w:numPr>')).map((p) => /<w:numId w:val="(\d+)"\/>/.exec(p.xml)?.[1]);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(documentXml).not.toContain('3. 確認');
  });

  it('清單項目之間的空行保留成空段落；緊密的清單不多空段', async () => {
    const loose = await paragraphsOfContent('- 第一項\n\n- 第二項');
    expect(loose.body.map((p) => p.text)).toEqual(['第一項', '', '第二項']);
    const two = await paragraphsOfContent('1. 甲\n\n\n2. 乙\n3. 丙');
    expect(two.body.map((p) => p.text)).toEqual(['甲', '', '', '乙', '丙']);
    const tight = await paragraphsOfContent('- 一\n- 二');
    expect(tight.body.map((p) => p.text)).toEqual(['一', '二']);
  });

  it('項目之間只有空白字元的行（半形空格、Tab、全形空格）也算空行', async () => {
    for (const blank of ['  ', '\t', '　', ' \t　 ']) {
      const spaced = await paragraphsOfContent(`- 第一項\n${blank}\n- 第二項`);
      expect(spaced.body.map((p) => p.text), JSON.stringify(blank)).toEqual(['第一項', '', '第二項']);
    }
    const ordered = await paragraphsOfContent('1. 甲\n  \n　\n2. 乙');
    expect(ordered.body.map((p) => p.text)).toEqual(['甲', '', '', '乙']);
    // 緊密清單仍不多空段
    const tight = await paragraphsOfContent('- 一\n- 二\n- 三');
    expect(tight.body.map((p) => p.text)).toEqual(['一', '二', '三']);
  });

  it('段落與清單之間、段落之間，只有空白字元的行也算空行；最後一項結尾不重複', async () => {
    const mixed = await paragraphsOfContent('前一段\n  \n- 項目\n　\n後一段');
    expect(mixed.body.map((p) => p.text)).toEqual(['前一段', '', '項目', '', '後一段']);
    const paragraphs = await paragraphsOfContent('**甲**\n\t\n乙');
    expect(paragraphs.body.map((p) => p.text)).toEqual(['甲', '', '乙']);
    const tail = await paragraphsOfContent('- 一\n- 二\n  \n');
    // 內容結尾的兩個換行就是兩個空行（與沒有標記時逐字按行的結果一致），不因空白字元行而多算或少算
    expect(tail.body.map((p) => p.text)).toEqual(['一', '二', '', '']);
  });

  it('只含 # 但不是標題的文字逐字按行輸出，下一行開頭的半形與全形空格都保留', async () => {
    const plain = await paragraphsOfContent('第一幕 #1\n    沈雨晴\n　　全形開頭');
    expect(plain.body.map((p) => p.text)).toEqual(['第一幕 #1', '    沈雨晴', '　　全形開頭']);
    // 真正的標題仍是標題
    const heading = await paragraphsOfContent('# 標題\n內文');
    expect(heading.body[0]!.xml).toMatch(BOLD);
  });

  it('走 Markdown 解析的段落，換行後的行首空白也不會被吃掉', async () => {
    const mixed = await paragraphsOfContent('**粗**開頭\n    四個半形\n　　兩個全形');
    expect(mixed.body.map((p) => p.text)).toEqual(['粗開頭', '    四個半形', '　　兩個全形']);
    const boldFirst = await paragraphsOfContent('第一行\n    **粗**後面');
    expect(boldFirst.body.map((p) => p.text)).toEqual(['第一行', '    粗後面']);
  });
});
