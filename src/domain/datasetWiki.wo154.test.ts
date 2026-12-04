import { describe, expect, it } from 'vitest';
import { DATASET_WIKI_LABELS } from '../copy/datasetExportCopy';
import type { FileCard } from '../db/projectFile';
import { datasetExportFilename, planDatasetExport, type DatasetScope } from './datasetExport';
import { DATASET_WIKI_CSS, DATASET_WIKI_SCRIPT } from './datasetWikiAssets';
import { datasetWikiHtml, wikiContentHtml, type WikiData } from './datasetWikiHtml';
import { fakeBookNodes } from './testing/wo103FakeBook';
import {
  DATASET_BOOK_TITLE,
  DATASET_CATEGORIES_META,
  DATASET_CATEGORY_ORDER,
  DATASET_INSPIRATION,
  HIDDEN_CARD_TITLE,
  datasetFixtureCards,
} from './testing/wo153DatasetFixture';

/**
 * WO-154：資料集網頁（Wiki）。全部是程式組出的範例，不碰真稿或 .db；也不使用樣品裡的範例故事。
 */

const NOW = new Date(2026, 11, 4, 14, 1);

const card = (seed: Partial<FileCard> & Pick<FileCard, 'id' | 'category' | 'title'>): FileCard => ({
  parent_id: null,
  content: '',
  color: '#3C3F41',
  is_collapsed: 0,
  sort_order: 1,
  ...seed,
});

function plan(
  cards: FileCard[] = datasetFixtureCards(),
  scope: DatasetScope = 'all',
  selected?: string[],
  title = DATASET_BOOK_TITLE,
  categoriesMeta = DATASET_CATEGORIES_META,
) {
  return planDatasetExport({
    bookTitle: title,
    source: { cards, categoryOrder: DATASET_CATEGORY_ORDER, categoriesMeta },
    nodes: fakeBookNodes(),
    scope,
    selected: selected ? new Set(selected) : undefined,
  });
}

function build(...args: Parameters<typeof plan>): { html: string; data: WikiData } {
  const html = datasetWikiHtml(plan(...args), NOW);
  const match = /<script type="application\/json" id="wiki-data">([\s\S]*?)<\/script>/.exec(html);
  return { html, data: JSON.parse(match![1]!) as WikiData };
}

const titleOf = (data: WikiData, title: string) => data.cards.find((item) => item.title === title)!;

describe('WO-154 網頁：範圍、順序與排除', () => {
  it('整份：可見分類依畫面順序、空分類不出現、樹序與層級正確', () => {
    const { data } = build();
    expect(data.categories.map((cat) => cat.name)).toEqual(['本書綱要', '角色', '世界觀', '時間軸', '靈感']);
    const roles = data.categories[1]!.ids.map((id) => data.cards.find((item) => item.id === id)!);
    expect(roles.map((item) => [item.title, item.level])).toEqual([
      ['沈雨晴', 0],
      ['隨身物品', 1],
      ['哨子', 2],
      ['（沒有標題的卡片）', 0],
      ['陳舟', 0],
    ]);
    expect(titleOf(data, '隨身物品').parent).toBe(titleOf(data, '沈雨晴').id);
    expect(titleOf(data, '沈雨晴').parent).toBeNull();
    expect(data.bookTitle).toBe(DATASET_BOOK_TITLE);
    expect(data.exportDate).toBe('2026年12月4日');
  });

  it('檔名：整份、單一分類、兩個以上分類都以 .html 結尾', () => {
    const all = plan();
    expect(datasetExportFilename(DATASET_BOOK_TITLE, 'all', all.chosen, NOW, 'html')).toBe('霧港範例_資料集_20261204-1401.html');
    const one = plan(undefined, 'selected', ['character']);
    expect(datasetExportFilename(DATASET_BOOK_TITLE, 'selected', one.chosen, NOW, 'html')).toBe('霧港範例_資料集_角色_20261204-1401.html');
    const two = plan(undefined, 'selected', ['character', 'world']);
    expect(datasetExportFilename(DATASET_BOOK_TITLE, 'selected', two.chosen, NOW, 'html')).toBe('霧港範例_資料集_自選分類_20261204-1401.html');
    // 沒給副檔名時仍是 .docx（Word 不變）
    expect(datasetExportFilename(DATASET_BOOK_TITLE, 'all', all.chosen, NOW)).toBe('霧港範例_資料集_20261204-1401.docx');
  });

  it('只選角色：沒有其他分類、沒有時間線；兩個分類都不含時間軸時同樣沒有時間線', () => {
    const { data, html } = build(undefined, 'selected', ['character']);
    expect(data.categories.map((cat) => cat.name)).toEqual(['角色']);
    expect(data.cards.map((item) => item.title)).not.toContain('燈塔熄滅');
    expect(data.cards.map((item) => item.title)).not.toContain('霧港');
    expect(data.timeline).toEqual([]);
    expect(html).not.toContain('燈塔熄滅');
  });

  it('最近刪除的卡與 ai_chat 不出現；內部欄位與卡片 id 不寫進檔', () => {
    const { html } = build();
    expect(html).not.toContain(HIDDEN_CARD_TITLE);
    expect(html).not.toContain('不該出現的對話');
    for (const id of ['sm-1', 'ch-1a', 'ch-1aa', 'wd-1', 'tl-1', 'parent_id', 'is_collapsed', 'extraColumns']) {
      expect(html, id).not.toContain(id);
    }
  });

  it('沒有活卡時規劃是 0 張（store 不交付空檔）', () => {
    expect(plan([]).cardCount).toBe(0);
    expect(plan(datasetFixtureCards(), 'selected', [DATASET_INSPIRATION]).cardCount).toBe(1);
  });

  it('首頁導言取第一張有內文的卡的第一段；全部沒有內文就是空字串', () => {
    expect(build().data.lead).toBe('一座靠燈號維生的港城。');
    const empty = [card({ id: 'a', category: 'character', title: '甲' })];
    expect(build(empty).data.lead).toBe('');
  });
});

describe('WO-154 網頁：自動連結與相關卡片', () => {
  const cards = [
    card({ id: 'a', category: 'character', title: '林采', sort_order: 1 }),
    card({ id: 'b', category: 'character', title: '林采禾', sort_order: 2, content: '林采禾自己不連自己。' }),
    card({ id: 'c', category: 'character', title: '路人', sort_order: 3, content: '見林采禾與林采，還有林采禾的朋友。' }),
    card({ id: 'd', category: 'world', title: '鹽線', sort_order: 1, content: '路人經過鹽線。' }),
    card({ id: 'e', category: 'world', title: '路人', sort_order: 2, content: '同名的另一張卡。' }),
  ];

  it('完整卡名變成連結，較長的優先，不會被短名切開', () => {
    const { data } = build(cards);
    const id = (title: string) => titleOf(data, title).id;
    const html = titleOf(data, '路人').html;
    expect(html.match(new RegExp(`<a class="wiki-link" href="#/c/${id('林采禾')}">林采禾</a>`, 'g'))).toHaveLength(2);
    expect(html.match(new RegExp(`<a class="wiki-link" href="#/c/${id('林采')}">林采</a>`, 'g'))).toHaveLength(1);
  });

  it('自己的卡名不連；兩張同名時連到本次輸出順序較早的那張', () => {
    const { data } = build(cards);
    expect(titleOf(data, '林采禾').html).toBe('<p>林采禾自己不連自己。</p>');
    expect(titleOf(data, '林采禾').rel).not.toContain(titleOf(data, '林采').id);
    const first = data.cards.find((item) => item.title === '路人')!;
    expect(titleOf(data, '鹽線').html).toContain(`href="#/c/${first.id}">路人</a>`);
  });

  it('沒有納入本次匯出的卡，被提到也不連', () => {
    const { data } = build(cards, 'selected', ['world']);
    expect(titleOf(data, '鹽線').html).toContain('href="#/c/');
    const onlyCharacter = build(cards, 'selected', ['character']).data;
    expect(titleOf(onlyCharacter, '路人').html).toContain('林采禾</a>');
    expect(build(cards, 'selected', ['world']).data.cards.map((item) => item.title)).not.toContain('林采');
  });

  it('相關卡片：互相提到完整卡名的卡，不重複列直接子卡與母卡', () => {
    const rel = [
      card({ id: 'x', category: 'character', title: '甲卡', content: '提到乙卡', sort_order: 1 }),
      card({ id: 'y', category: 'character', title: '乙卡', sort_order: 2 }),
      card({ id: 'z', category: 'character', title: '丙卡', parent_id: 'x', content: '提到甲卡', sort_order: 1 }),
    ];
    const { data } = build(rel);
    const id = (title: string) => titleOf(data, title).id;
    expect(titleOf(data, '甲卡').rel).toEqual([id('乙卡')]);
    expect(titleOf(data, '乙卡').rel).toEqual([id('甲卡')]);
    expect(titleOf(data, '丙卡').rel).toEqual([]);
  });

  it('程式碼區塊與表格裡的字不自動連結；小標題裡的完整卡名會連', () => {
    const html = wikiContentHtml('# 林采禾\n\n```\n林采禾\n```', (text) => `[${text}]`);
    expect(html).toContain('<h2>[林采禾]</h2>');
    expect(html.match(/\[林采禾\]/g)).toEqual(['[林采禾]']);
    expect(wikiContentHtml('## [林采禾](https://example.test/)', (text) => `[${text}]`)).toBe(
      '<h3>[林采禾](https://example.test/)</h3>',
    );
    expect(wikiContentHtml('## `林采禾`', (text) => `[${text}]`)).toBe('<h3>`林采禾`</h3>');
  });
});

describe('WO-154 網頁：時間線', () => {
  it('只放最上層事件、依故事順序；未連章（含章已不存在）標空心；子卡不上線', () => {
    const cards = [
      ...datasetFixtureCards(),
      card({ id: 'tl-1a', category: 'timeline', title: '事件子卡', parent_id: 'tl-1', content: '子卡內容' }),
    ];
    const { data } = build(cards);
    expect(data.timeline).toHaveLength(2);
    expect(data.timeline[0]!.id).toBe(titleOf(data, '燈塔熄滅').id);
    expect(data.timeline[1]!.id).toBe(titleOf(data, '重逢').id);
    expect(data.timeline[1]).toMatchObject({ none: true, back: false });
    expect(data.timeline.map((event) => event.id)).not.toContain(titleOf(data, '事件子卡').id);
    expect(titleOf(data, '事件子卡').parent).toBe(titleOf(data, '燈塔熄滅').id);
  });

  it('倒敘：較晚讀到、故事裡卻更早的事件標倒敘', () => {
    const cards = [
      card({ id: 'e1', category: 'timeline', title: '很早的事', timelineOrder: 0, chapterId: 'c2', sort_order: 1 }),
      card({ id: 'e2', category: 'timeline', title: '後來的事', timelineOrder: 1, chapterId: 'c1', sort_order: 2 }),
      card({ id: 'e3', category: 'timeline', title: '還沒寫的事', timelineOrder: 2, chapterId: null, sort_order: 3 }),
    ];
    const { data } = build(cards);
    const flags = Object.fromEntries(data.timeline.map((event) => [data.cards.find((item) => item.id === event.id)!.title, event]));
    expect(data.timeline.map((event) => data.cards.find((item) => item.id === event.id)!.title)).toEqual(['很早的事', '後來的事', '還沒寫的事']);
    expect(flags['很早的事']).toMatchObject({ back: true, none: false });
    expect(flags['後來的事']).toMatchObject({ back: false, none: false });
    expect(flags['還沒寫的事']).toMatchObject({ back: false, none: true });
  });

  it('補充晶片與 Word 補充行同一套用字', () => {
    const { data } = build();
    expect(titleOf(data, '燈塔熄滅').chips).toEqual([
      { k: 'time', t: '故事時間：十年前・冬' },
      { k: '', t: '故事裡第 1 件' },
      { k: 'ch', t: '出現在哪一章：第一章　燈號' },
    ]);
    expect(titleOf(data, '重逢').chips).toEqual([{ k: 'none', t: DATASET_WIKI_LABELS.unassigned }]);
    expect(titleOf(data, '沈雨晴').chips).toEqual([]);
  });
});

describe('WO-154 網頁：色點', () => {
  it('預設色（大小寫皆可）沒有顏色；自選色保留為小寫 #rrggbb', () => {
    const cards = [
      card({ id: 'a', category: 'character', title: '甲', color: '#3C3F41' }),
      card({ id: 'b', category: 'character', title: '乙', color: '#3c3f41', sort_order: 2 }),
      card({ id: 'c', category: 'character', title: '丙', color: '#FF0000', sort_order: 3 }),
      card({ id: 'd', category: 'character', title: '丁', color: 'red;background:url(x)', sort_order: 4 }),
    ];
    const { data, html } = build(cards);
    expect(data.cards.map((item) => item.color)).toEqual(['', '', '#ff0000', '']);
    expect(html).not.toContain('url(x)');
    expect(html.toLowerCase()).not.toContain('#3c3f41');
  });
});

describe('WO-154 網頁：內文轉寫', () => {
  it('粗體、斜體、小標題、清單轉成看起來的樣子', () => {
    const html = wikiContentHtml('# 標題\n\n**粗**與*斜*\n\n- 甲\n- 乙');
    expect(html).toContain('<h2>標題</h2>');
    expect(html).toContain('<p><strong>粗</strong>與<em>斜</em></p>');
    expect(html).toContain('<ul><li>甲</li><li>乙</li></ul>');
  });

  it('清單從 3 起編，網頁裡也從 3 起', () => {
    expect(wikiContentHtml('3. 丙\n4. 丁')).toContain('<ol start="3"><li>丙</li><li>丁</li></ol>');
    expect(wikiContentHtml('1. 甲\n2. 乙')).toContain('<ol><li>甲</li><li>乙</li></ol>');
  });

  it('內容開頭空白與多出來的空行不被吃掉', () => {
    expect(wikiContentHtml('  縮排開頭')).toContain('<p>  縮排開頭</p>');
    expect(wikiContentHtml('甲\n  第二行縮排')).toContain('<br>  第二行縮排');
    expect(wikiContentHtml('甲\n\n\n乙')).toContain('<p>甲</p><p class="gap"></p><p>乙</p>');
    expect(wikiContentHtml('甲\n\n乙')).toBe('<p>甲</p><p>乙</p>');
    expect(wikiContentHtml('\n\n甲')).toContain('<p class="gap"></p><p>甲</p>');
    expect(wikiContentHtml('')).toBe('');
    expect(wikiContentHtml('- 第一段\n\n  第二段')).toBe('<ul><li>第一段<br><br>第二段</li></ul>');
    expect(wikiContentHtml('- 第一段\n\n\n  第二段')).toBe('<ul><li>第一段<br><br><br>第二段</li></ul>');
  });

  it('引用區塊轉寫；表格、原始 HTML 與圖片語法當純文字', () => {
    expect(wikiContentHtml('> 引言')).toBe('<blockquote><p>引言</p></blockquote>');
    const raw = wikiContentHtml('| a | b |\n| - | - |\n| 1 | 2 |');
    expect(raw).not.toContain('<table');
    expect(raw).toContain('| a | b |');
    expect(wikiContentHtml('<div>x</div>')).not.toContain('<div>');
    expect(wikiContentHtml('![替代文字](x.png)')).toBe('<p>![替代文字](x.png)</p>');
    expect(wikiContentHtml('![替代文字](x.png)')).not.toContain('<img');
    expect(wikiContentHtml('![港口配置](林采禾.png)', (text) => `[${text}]`)).toBe('<p>![港口配置](林采禾.png)</p>');
  });
});

describe('WO-154 網頁：搜尋', () => {
  function searchHelpers() {
    const start = DATASET_WIKI_SCRIPT.indexOf('function fieldHas');
    const end = DATASET_WIKI_SCRIPT.indexOf('function renderSearch');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return new Function(`${DATASET_WIKI_SCRIPT.slice(start, end)}; return { fieldHas, snippet, previewSource };`)() as {
      fieldHas: (text: string, q: string) => boolean;
      snippet: (text: string, q: string) => string;
      previewSource: (card: { text: string; time: string }, q: string) => string;
    };
  }

  it('只命中故事時間時，摘要改用故事時間，並能標出命中字', () => {
    const cards = [
      card({
        id: 't1',
        category: 'timeline',
        title: '抵達港口',
        content: '船靠岸了',
        storyTime: '冬至夜',
        timelineOrder: 0,
      }),
    ];
    const { data } = build(cards);
    const event = titleOf(data, '抵達港口');
    expect(event.time).toBe('冬至夜');
    expect(event.text).toBe('船靠岸了');
    const { previewSource, fieldHas } = searchHelpers();
    expect(fieldHas(`${event.title}\n${event.text}\n${event.time}`, '冬至夜')).toBe(true);
    expect(previewSource(event, '冬至夜')).toBe('冬至夜');
    expect(previewSource(event, '船靠岸')).toBe('船靠岸了');
  });
});

describe('WO-154 網頁：跳脫與離線', () => {
  const evil = [
    card({
      id: 'e1',
      category: 'character',
      title: '<script>alert(1)</script>',
      content: '<script>alert(2)</script>\n\n[點我](javascript:alert(3)) <img src=x onerror=alert(4)> `<b>` "引號" \'單引號\'',
    }),
    card({ id: 'e2', category: 'world', title: '含網址', content: '見 https://example.invalid/a?b=1&c=2 與 [x](https://example.invalid/y)' }),
  ];
  const meta = JSON.stringify({ [DATASET_INSPIRATION]: '<i>分類</i>' });

  it('惡意內容被跳脫或降為純文字，檔裡只有兩個 script（資料與程式）', () => {
    const { html, data } = build(evil, 'all', undefined, '</script><script>alert(5)</script>', meta);
    expect(html.match(/<script/g)).toHaveLength(2);
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).not.toContain('alert(1)</script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('<title>&lt;/script&gt;&lt;script&gt;alert(5)&lt;/script&gt;　資料集</title>');
    const jsonBlock = /<script type="application\/json" id="wiki-data">([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(jsonBlock).not.toMatch(/[<>&]/);
    const body = titleOf(data, '<script>alert(1)</script>').html;
    expect(body).not.toContain('<script');
    expect(body).not.toContain('<img');
    expect(body).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
    expect(body).toContain('&lt;img src=x onerror=alert(4)&gt;');
  });

  it('卡片裡的網址只當純文字：沒有任何指向外面的 href，內文連結只有檔內的 #/c/', () => {
    const { data, html } = build(evil);
    for (const item of data.cards) {
      for (const match of item.html.matchAll(/href="([^"]*)"/g)) expect(match[1]).toMatch(/^#\/c\/c\d+$/);
    }
    expect(titleOf(data, '含網址').html).toContain('https://example.invalid/a?b=1&amp;c=2');
    expect(html).not.toMatch(/href="(?:https?|javascript|data|vbscript|file):/i);
    expect(html).not.toContain('href="javascript');
  });

  it('不含外部資源、不發 fetch、不碰 localStorage、不含樣品註記', () => {
    const { html } = build();
    expect(html).not.toMatch(/https?:|\/\/|@import|url\(|<link|<img|<iframe|<object|<embed/i);
    expect(DATASET_WIKI_SCRIPT).not.toMatch(/fetch|XMLHttpRequest|localStorage|sessionStorage|eval\(|WebSocket|sendBeacon|document\.write/);
    expect(DATASET_WIKI_CSS).not.toMatch(/https?:|url\(|@import|@font-face/);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain('這是樣品');
    expect(html).not.toContain('旱季的河燈');
    expect(html).not.toMatch(/\.woff|base64/i);
  });

  it('腳本語法正確，且色票與字型對齊樣品', () => {
    expect(() => new Function(DATASET_WIKI_SCRIPT)).not.toThrow();
    for (const token of ['--bg: #121A16', '--panel: #18221D', '--accent: #8FCBB5', '--search-current: #E5C07B', '--final: #E3C26F']) {
      expect(DATASET_WIKI_CSS).toContain(token);
    }
    expect(DATASET_WIKI_CSS).toContain('"Iansui", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif');
    expect(DATASET_WIKI_CSS).toContain('@media (max-width: 800px)');
  });

  it('頁面骨架：標題、目錄按鈕、搜尋框用字', () => {
    const { html } = build();
    expect(html).toContain('<title>霧港範例　資料集</title>');
    expect(html).toContain('>目錄</button>');
    expect(html).toContain('placeholder="搜尋卡片"');
    expect(html).toContain('lang="zh-Hant"');
  });
});
