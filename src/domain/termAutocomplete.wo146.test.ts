import { describe, expect, it } from 'vitest';
import { DEMO_CARDS, DEMO_CATEGORIES_META_RAW, DEMO_CATEGORY_ORDER_RAW } from '../data/demoCards';
import { DEMO_PROJECTS } from '../data/demo';
import type { FileCard } from '../db/projectFile';
import {
  CATEGORY_AI_CHAT,
  CATEGORY_CHARACTER,
  CATEGORY_SUMMARY,
  CATEGORY_TIMELINE,
  CATEGORY_WORLD,
  resolveVisibleCategories,
} from './cardCategories';
import { deletedFromCard } from './cardArchive';
import {
  buildTermAutocompleteIndex,
  createTermIndexCache,
  matchTermAtSelection,
  meetsMinTriggerLength,
  normalizeTermTitle,
  readAutocompleteCardsSource,
  sameAutocompleteMatch,
  type TextSliceReader,
} from './termAutocomplete';
import { reduce } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';

function buildCountingReader(text: string) {
  let sliceCalls = 0;
  let totalCharsRead = 0;
  const reader: TextSliceReader = {
    get length() {
      return text.length;
    },
    slice(start: number, end: number) {
      sliceCalls += 1;
      const chunk = text.slice(start, end);
      totalCharsRead += chunk.length;
      return chunk;
    },
  };
  return {
    reader,
    getStats: () => ({ sliceCalls, totalCharsRead }),
    reset: () => {
      sliceCalls = 0;
      totalCharsRead = 0;
    },
  };
}

function makeCard(
  id: string,
  title: string,
  category = CATEGORY_CHARACTER,
  sortOrder = 1,
): FileCard {
  return {
    id,
    parent_id: null,
    category,
    title,
    content: '【範例】測試卡片內容',
    color: '#3C3F41',
    is_collapsed: 0,
    sort_order: sortOrder,
  };
}

describe('WO-146 專有名詞自動補全：標題正規化、觸發門檻與分類過濾', () => {
  it('去掉開頭「【範例】」前綴；沒有此前綴則照原樣', () => {
    expect(normalizeTermTitle('【範例】沈雨晴')).toBe('沈雨晴');
    expect(normalizeTermTitle('  【範例】 陸明遠  ')).toBe('陸明遠');
    expect(normalizeTermTitle('霧港燈塔')).toBe('霧港燈塔');
  });

  it('中文至少 2 字、純英數至少 3 字母或數字才觸發', () => {
    expect(meetsMinTriggerLength('')).toBe(false);
    expect(meetsMinTriggerLength('沈')).toBe(false);
    expect(meetsMinTriggerLength('沈雨')).toBe(true);
    expect(meetsMinTriggerLength('AB')).toBe(false);
    expect(meetsMinTriggerLength('ABC')).toBe(true);
    expect(meetsMinTriggerLength('A1')).toBe(false);
    expect(meetsMinTriggerLength('A12')).toBe(true);
    expect(meetsMinTriggerLength('A區')).toBe(true);
    expect(meetsMinTriggerLength('...')).toBe(false);
  });

  it('內建範例書：沈雨→沈雨晴、陸明→陸明遠、黑潮→黑潮商會、第三→第三號碼頭；綱要／時間軸／超長或含冒號排除', () => {
    const categories = resolveVisibleCategories({
      categoryOrder: DEMO_CATEGORY_ORDER_RAW,
      categoriesMeta: DEMO_CATEGORIES_META_RAW,
      cards: DEMO_CARDS,
    });
    const index = buildTermAutocompleteIndex(DEMO_CARDS, categories);

    const shen = matchTermAtSelection(index, '她看著沈雨', 5, 5);
    expect(shen.kind).toBe('complete');
    if (shen.kind === 'complete') {
      expect(shen.matchedPrefix).toBe('沈雨');
      expect(shen.matchedLength).toBe(2);
      expect(shen.candidates.map((c) => c.title)).toEqual(['沈雨晴']);
    }

    const lu = matchTermAtSelection(index, '陸明', 2, 2);
    expect(lu.kind).toBe('complete');
    if (lu.kind === 'complete') {
      expect(lu.candidates.map((c) => c.title)).toEqual(['陸明遠']);
    }

    const hei = matchTermAtSelection(index, '黑潮', 2, 2);
    expect(hei.kind).toBe('complete');
    if (hei.kind === 'complete') {
      expect(hei.candidates.map((c) => c.title)).toEqual(['黑潮商會']);
    }

    const pier = matchTermAtSelection(index, '第三', 2, 2);
    expect(pier.kind).toBe('complete');
    if (pier.kind === 'complete') {
      expect(pier.candidates.map((c) => c.title)).toEqual(['第三號碼頭']);
    }

    // 綱要「核心主線：燈塔熄滅之夜」與時間軸「十年前：海潮大退事件」含冒號且屬排除分類，不出現
    expect(matchTermAtSelection(index, '核心', 2, 2).kind).toBe('none');
    expect(matchTermAtSelection(index, '十年', 2, 2).kind).toBe('none');
    // 「防波堤盡頭的紅磚倉庫」（10 字）可以提示；但世界觀「霧港地理與海潮氣候」（10 字）可，「雨霧街二十七號雜貨鋪」（11 字）可，超過 12 字排除
    expect(matchTermAtSelection(index, '雨霧', 2, 2).kind).toBe('complete');
  });

  it('排除本書綱要、時間軸、AI 對話紀錄、靈感，以及超過 12 字或含冒號的卡片', () => {
    const customNormalId = 'custom_11111111';
    const customIdeaId = 'custom_22222222';
    const order = JSON.stringify([
      CATEGORY_SUMMARY,
      CATEGORY_CHARACTER,
      CATEGORY_WORLD,
      CATEGORY_TIMELINE,
      CATEGORY_AI_CHAT,
      customIdeaId,
      customNormalId,
    ]);
    const meta = JSON.stringify({
      [customIdeaId]: '靈感',
      [customNormalId]: '法器',
    });
    const cards: FileCard[] = [
      makeCard('c-sum', '【範例】王國綱要', CATEGORY_SUMMARY, 1),
      makeCard('c-tl', '【範例】王國紀年', CATEGORY_TIMELINE, 1),
      makeCard('c-ai', '【範例】王國對話', CATEGORY_AI_CHAT, 1),
      makeCard('c-idea', '【範例】王國靈感', customIdeaId, 1),
      makeCard('c-colon-zh', '【範例】王國：秘聞', CATEGORY_WORLD, 1),
      makeCard('c-colon-en', '【範例】王國:秘聞', CATEGORY_WORLD, 2),
      makeCard('c-long', '【範例】一二三四五六七八九十甲乙丙', CATEGORY_WORLD, 3), // 13 字 > 12
      makeCard('c-ok-12', '【範例】一二三四五六七八九十甲乙', CATEGORY_WORLD, 4), // 12 字恰可
      makeCard('c-ok-custom', '【範例】王國印記', customNormalId, 1),
    ];
    const categories = resolveVisibleCategories({ categoryOrder: order, categoriesMeta: meta, cards });
    const index = buildTermAutocompleteIndex(cards, categories);

    const m1 = matchTermAtSelection(index, '王國', 2, 2);
    expect(m1.kind).toBe('complete');
    if (m1.kind === 'complete') {
      expect(m1.candidates.map((c) => c.title)).toEqual(['王國印記']);
    }

    const m12 = matchTermAtSelection(index, '一二', 2, 2);
    expect(m12.kind).toBe('complete');
    if (m12.kind === 'complete') {
      expect(m12.candidates.map((c) => c.title)).toEqual(['一二三四五六七八九十甲乙']);
    }
  });

  it('英文卡片需打滿 3 字母才提示，並避免單字中間誤觸發', () => {
    const cards = [makeCard('c-en', '【範例】Arcadia', CATEGORY_CHARACTER, 1)];
    const categories = resolveVisibleCategories({
      categoryOrder: DEMO_CATEGORY_ORDER_RAW,
      categoriesMeta: '{}',
      cards,
    });
    const index = buildTermAutocompleteIndex(cards, categories);

    expect(matchTermAtSelection(index, 'Ar', 2, 2).kind).toBe('none');
    const hit = matchTermAtSelection(index, 'in Arc', 6, 6);
    expect(hit.kind).toBe('complete');
    if (hit.kind === 'complete') {
      expect(hit.matchedPrefix).toBe('Arc');
      expect(hit.candidates[0]!.title).toBe('Arcadia');
    }
    // 單字中間不誤觸發
    expect(matchTermAtSelection(index, 'xarc', 4, 4).kind).toBe('none');
    // 完整打出時切換為看這張卡
    const exact = matchTermAtSelection(index, 'arcadia', 7, 7);
    expect(exact.kind).toBe('view');
  });
});

describe('WO-146 排序、上限 3 個、同名加分類與「看這張卡」', () => {
  it('最多列 3 個，依分類順序再依卡片順序排列；同名加「・分類名」', () => {
    const customId = 'custom_aaaa1111';
    const order = JSON.stringify([CATEGORY_WORLD, CATEGORY_CHARACTER, customId]);
    const meta = JSON.stringify({ [customId]: '道具' });
    const cards: FileCard[] = [
      makeCard('c-char-2', '【範例】蒼海秘境', CATEGORY_CHARACTER, 2),
      makeCard('c-char-1', '【範例】蒼海之歌', CATEGORY_CHARACTER, 1),
      makeCard('c-world-1', '【範例】蒼海之城', CATEGORY_WORLD, 1),
      makeCard('c-custom-1', '【範例】蒼海羅盤', customId, 1),
    ];
    const categories = resolveVisibleCategories({ categoryOrder: order, categoriesMeta: meta, cards });
    const index = buildTermAutocompleteIndex(cards, categories);

    const match = matchTermAtSelection(index, '蒼海', 2, 2);
    expect(match.kind).toBe('complete');
    if (match.kind === 'complete') {
      expect(match.candidates).toHaveLength(3);
      // 分類順序 world -> character（sort_order 1 -> 2）
      expect(match.candidates.map((c) => c.title)).toEqual([
        '蒼海之城',
        '蒼海之歌',
        '蒼海秘境',
      ]);
    }

    // 同名卡片在標題後加上「・分類名」，但實質插入的 title 仍是純名稱
    const dupCards: FileCard[] = [
      makeCard('d-1', '【範例】沈雨晴', CATEGORY_CHARACTER, 1),
      makeCard('d-2', '【範例】沈雨晴', CATEGORY_WORLD, 1),
    ];
    const dupIndex = buildTermAutocompleteIndex(dupCards, categories);
    const dupPrefix = matchTermAtSelection(dupIndex, '沈雨', 2, 2);
    expect(dupPrefix.kind).toBe('complete');
    if (dupPrefix.kind === 'complete') {
      expect(dupPrefix.candidates.map((c) => c.displayLabel)).toEqual([
        '沈雨晴・世界觀',
        '沈雨晴・角色',
      ]);
      expect(dupPrefix.candidates.map((c) => c.title)).toEqual(['沈雨晴', '沈雨晴']);
    }

    // 打完完整名稱：不提示補全，改顯示「看這張卡」
    const dupExact = matchTermAtSelection(dupIndex, '走進沈雨晴的世界', 5, 5);
    expect(dupExact.kind).toBe('view');
    if (dupExact.kind === 'view') {
      expect(dupExact.cards.map((c) => c.displayLabel)).toEqual([
        '沈雨晴・世界觀',
        '沈雨晴・角色',
      ]);
    }
  });

  it('游標停在完整名稱中段、開頭或選取完整名稱時，都顯示「看這張卡」', () => {
    const categories = resolveVisibleCategories({
      categoryOrder: DEMO_CATEGORY_ORDER_RAW,
      categoriesMeta: DEMO_CATEGORIES_META_RAW,
      cards: DEMO_CARDS,
    });
    const index = buildTermAutocompleteIndex(DEMO_CARDS, categories);
    const body = '今天沈雨晴來到霧港。';

    // 停在尾端（offset 5）
    expect(matchTermAtSelection(index, body, 5, 5).kind).toBe('view');
    // 停在中段（offset 3）
    expect(matchTermAtSelection(index, body, 3, 3).kind).toBe('view');
    // 停在開頭（offset 2）
    expect(matchTermAtSelection(index, body, 2, 2).kind).toBe('view');
    // 選取整段「沈雨晴」（2..5）
    const selected = matchTermAtSelection(index, body, 2, 5);
    expect(selected.kind).toBe('view');
    if (selected.kind === 'view') {
      expect(selected.cards[0]!.cardId).toBe('20000000-0000-4000-8000-000000000001');
    }
    // 選取不相符的字不觸發
    expect(matchTermAtSelection(index, body, 0, 2).kind).toBe('none');
  });
});

describe('WO-146 卡片變更連動（改標題、新增、刪除、從最近刪除放回）', () => {
  it('改標題、新增、刪除與放回後，readAutocompleteCardsSource 與索引立刻反映（含內建範例書 fog）', () => {
    let state = demoFixtureState();
    const fogId = DEMO_PROJECTS[0]!.id;
    const cache = createTermIndexCache();

    const readIndex = () => {
      const proj = state.projects.find((p) => p.id === fogId) ?? null;
      const src = readAutocompleteCardsSource(state, fogId, proj);
      return cache.get(src.cards, src.categoryOrder, src.categoriesMeta);
    };

    // 初始找得到「沈雨晴」
    expect(matchTermAtSelection(readIndex(), '沈雨', 2, 2).kind).toBe('complete');

    // 1. 刪除沈雨晴（含其子卡記錄）→ 不再提示
    const fogBefore = state.projects.find((p) => p.id === fogId)!;
    const shenId = '20000000-0000-4000-8000-000000000001';
    const delRecord = deletedFromCard(fogBefore.cards!, shenId, Date.now(), 'del-shen')!;
    state = reduce(state, { type: 'delete-card', projectId: fogId, cardId: shenId });
    expect(matchTermAtSelection(readIndex(), '沈雨', 2, 2).kind).toBe('none');

    // 2. 從最近刪除放回 → 恢復提示
    state = reduce(state, { type: 'restore-deleted-card', projectId: fogId, record: delRecord });
    expect(matchTermAtSelection(readIndex(), '沈雨', 2, 2).kind).toBe('complete');

    // 3. 改標題 → 舊名消失、新名可提示
    state = reduce(state, {
      type: 'update-card',
      projectId: fogId,
      cardId: shenId,
      patch: { title: '【範例】林秋華' },
    });
    expect(matchTermAtSelection(readIndex(), '沈雨', 2, 2).kind).toBe('none');
    const renamed = matchTermAtSelection(readIndex(), '林秋', 2, 2);
    expect(renamed.kind).toBe('complete');
    if (renamed.kind === 'complete') {
      expect(renamed.candidates[0]!.title).toBe('林秋華');
    }

    // 4. 新增卡片 → 立刻加入提示
    const currentCards = state.projects.find((p) => p.id === fogId)!.cards!;
    state = reduce(state, {
      type: 'set-cards',
      projectId: fogId,
      cards: [...currentCards, makeCard('new-1', '【範例】青銅鑰匙', CATEGORY_WORLD, 99)],
    });
    const added = matchTermAtSelection(readIndex(), '青銅', 2, 2);
    expect(added.kind).toBe('complete');
    if (added.kind === 'complete') {
      expect(added.candidates[0]!.title).toBe('青銅鑰匙');
    }
  });
});

describe('WO-146 效能硬性要求（10 萬字章＋數百張【範例】卡）', () => {
  it('單次比對讀取字元數 ≤ 2×12（24 字元）；索引只在 cards 身分變更時重建', () => {
    // 程式產生 > 10 萬字【範例】長章字串
    const unit = '【範例】海霧沿著石階緩緩漫過防波堤，遠方燈塔在風聲裡閃爍著微弱光芒。';
    const chapter100k = unit.repeat(3000) + '沈雨';
    expect(chapter100k.length).toBeGreaterThan(100_000);

    // 程式產生 400 張【範例】卡片
    const cards: FileCard[] = Array.from({ length: 400 }, (_, i) =>
      makeCard(
        `perf-${i}`,
        i === 0 ? '【範例】沈雨晴' : `【範例】測試角色${i}`,
        i % 2 === 0 ? CATEGORY_CHARACTER : CATEGORY_WORLD,
        i + 1,
      ),
    );
    const cache = createTermIndexCache();
    const index1 = cache.get(cards, DEMO_CATEGORY_ORDER_RAW, DEMO_CATEGORIES_META_RAW);
    expect(cache.getBuildCount()).toBe(1);

    // 同一份 cards 參照反覆呼叫（模擬開章、打字期間重畫）→ 不重建
    for (let i = 0; i < 50; i += 1) {
      const same = cache.get(cards, DEMO_CATEGORY_ORDER_RAW, DEMO_CATEGORIES_META_RAW);
      expect(same).toBe(index1);
    }
    expect(cache.getBuildCount()).toBe(1);

    // 換了新的 cards 陣列身分才重建
    const nextCards = [...cards, makeCard('perf-400', '【範例】燈塔秘道', CATEGORY_WORLD, 401)];
    const index2 = cache.get(nextCards, DEMO_CATEGORY_ORDER_RAW, DEMO_CATEGORIES_META_RAW);
    expect(index2).not.toBe(index1);
    expect(cache.getBuildCount()).toBe(2);

    // 單次比對讀取字元數計數檢查
    const counting = buildCountingReader(chapter100k);

    // 1. 前綴比對（文末）
    const caretEnd = chapter100k.length;
    const m1 = matchTermAtSelection(index2, counting.reader, caretEnd, caretEnd);
    expect(m1.kind).toBe('complete');
    expect(counting.getStats().sliceCalls).toBe(1);
    expect(counting.getStats().totalCharsRead).toBeLessThanOrEqual(2 * 12);

    // 2. 無命中（章中段）：假設正文中間有「測試角色10」附近
    counting.reset();
    const mid = 50_000;
    matchTermAtSelection(index2, counting.reader, mid, mid);
    expect(counting.getStats().sliceCalls).toBe(1);
    expect(counting.getStats().totalCharsRead).toBeLessThanOrEqual(2 * 12);

    // 3. 長選取：直接短路，讀 0 字元
    counting.reset();
    expect(matchTermAtSelection(index2, counting.reader, 100, 50_000).kind).toBe('none');
    expect(counting.getStats().totalCharsRead).toBe(0);

    // 4. sameAutocompleteMatch 相等判斷正確
    expect(sameAutocompleteMatch(m1, m1)).toBe(true);
    expect(sameAutocompleteMatch(m1, { kind: 'none' })).toBe(false);
  });
});
