import { describe, expect, it } from 'vitest';
import { resolveLayoutMode, type LayoutMode } from '../layout/layoutMode';
import { createOutlineMemo } from './chapterOutline';
import {
  buildEventIndex,
  buildOverviewModel,
  buildPanelSections,
  chapterEventsView,
  navItemIds,
  overviewAvailable,
  overviewColumns,
  overviewPanelPlacement,
  planLink,
  resolveLastPlaceChapter,
  resolveUndo,
  shouldLeaveOverview,
  shouldRedirectOnEnter,
} from './overview';
import { eventCard, longEvents, longNodes, sampleNodes } from './testing/overviewFixture';

const MODES: LayoutMode[] = ['phone-portrait', 'phone-landscape', 'medium', 'wide'];

describe('WO-149 導覽項目與入口', () => {
  it('手機直拿、橫拿五項且不含俯瞰模式', () => {
    for (const mode of ['phone-portrait', 'phone-landscape'] as const) {
      expect(navItemIds(mode)).toEqual(['write', 'cards', 'files', 'stats', 'settings']);
      expect(overviewAvailable(mode)).toBe(false);
    }
  });

  it('中等與寬版六項，俯瞰模式在資料集之後', () => {
    for (const mode of ['medium', 'wide'] as const) {
      expect(navItemIds(mode)).toEqual(['write', 'cards', 'overview', 'files', 'stats', 'settings']);
      expect(overviewAvailable(mode)).toBe(true);
    }
  });

  it('所有版面的項目數只有五或六', () => {
    expect(MODES.map((mode) => navItemIds(mode).length)).toEqual([5, 5, 6, 6]);
  });
});

describe('WO-149 離開規則只看寬度', () => {
  it('寬度小於 600 才離開', () => {
    expect(shouldLeaveOverview(599)).toBe(true);
    expect(shouldLeaveOverview(600)).toBe(false);
    expect(shouldLeaveOverview(1280)).toBe(false);
  });

  it('鍵盤升起的尺寸（被判成手機橫拿）不得離開', () => {
    for (const [width, height] of [
      [1280, 450],
      [1180, 420],
      [1024, 300],
      [852, 393],
    ] as const) {
      expect(resolveLayoutMode(width, height).mode).toBe('phone-landscape');
      expect(shouldLeaveOverview(width)).toBe(false);
    }
  });

  it('直接進入時，手機直拿與手機橫拿（含 852×393）會被導回，平板與電腦不會', () => {
    expect(shouldRedirectOnEnter(resolveLayoutMode(390, 844).mode)).toBe(true);
    expect(shouldRedirectOnEnter(resolveLayoutMode(852, 393).mode)).toBe(true);
    expect(shouldRedirectOnEnter(resolveLayoutMode(844, 390).mode)).toBe(true);
    expect(shouldRedirectOnEnter(resolveLayoutMode(820, 1180).mode)).toBe(false);
    expect(shouldRedirectOnEnter(resolveLayoutMode(1440, 900).mode)).toBe(false);
  });
});

describe('WO-149 欄數與面板形式（只用寬度）', () => {
  it('電腦約 4 欄、iPad 橫拿約 3 欄、iPad 直拿 2 欄', () => {
    expect(overviewColumns(1440, false)).toBe(4);
    expect(overviewColumns(1180, false)).toBe(3);
    expect(overviewColumns(820, false)).toBe(2);
    expect(overviewColumns(600, false)).toBe(1);
  });

  it('右側面板開著時少一欄；底部面板不影響欄數', () => {
    expect(overviewColumns(1440, true)).toBe(overviewColumns(1440, false) - 1);
    expect(overviewColumns(820, true)).toBe(overviewColumns(820, false));
  });

  it('寬度 1024 以上在右側，否則在底部', () => {
    expect(overviewPanelPlacement(1024)).toBe('side');
    expect(overviewPanelPlacement(1023)).toBe('bottom');
    expect(overviewPanelPlacement(820)).toBe('bottom');
  });
});

describe('WO-149 事件點對應', () => {
  const nodes = sampleNodes();

  it('依故事順序排進所屬章；連到已不存在章的視為未連', () => {
    const cards = [
      eventCard('e2', { timelineOrder: 2, chapterId: 'c1', title: '乙', storyTime: '第二日' }),
      eventCard('e1', { timelineOrder: 1, chapterId: 'c1', title: '甲' }),
      eventCard('e3', { timelineOrder: 3, chapterId: 'gone' }),
      eventCard('e4', { timelineOrder: 4, chapterId: 'v1' }),
      eventCard('e5', { timelineOrder: 5, chapterId: 's1' }),
    ];
    const index = buildEventIndex(cards, nodes);
    expect(index.byChapter.get('c1')?.map((event) => event.id)).toEqual(['e1', 'e2']);
    expect(index.byChapter.get('c1')?.map((event) => event.storyPosition)).toEqual([1, 2]);
    expect(index.unlinked.map((event) => event.id)).toEqual(['e3', 'e4', 'e5']);
    expect(index.total).toBe(5);
    expect(index.events[1]?.storyTime).toBe('第二日');
  });

  it('子卡與其他分類的卡不算事件', () => {
    const cards = [
      eventCard('e1', { timelineOrder: 1 }),
      eventCard('child', { parent_id: 'e1' }),
      eventCard('other', { category: 'character' }),
    ];
    expect(buildEventIndex(cards, nodes).total).toBe(1);
  });

  it('前 3 個加「還有 N 個」', () => {
    const cards = ['a', 'b', 'c', 'd', 'e'].map((id, i) => eventCard(id, { timelineOrder: i + 1, chapterId: 'c2' }));
    const view = chapterEventsView(buildEventIndex(cards, nodes).byChapter.get('c2'));
    expect(view.items.map((event) => event.id)).toEqual(['a', 'b', 'c']);
    expect(view.total).toBe(5);
    expect(view.more).toBe(2);
    expect(chapterEventsView(undefined)).toEqual({ items: [], total: 0, more: 0 });
  });

  it('只建一份對應表：同一份 index 供所有章使用', () => {
    const cards = [eventCard('a', { timelineOrder: 1, chapterId: 'c1' }), eventCard('b', { timelineOrder: 2, chapterId: 'c3' })];
    const index = buildEventIndex(cards, nodes);
    const model = buildOverviewModel(nodes, index);
    expect(model.sections[0]?.eventCount).toBe(1);
    expect(model.sections[1]?.eventCount).toBe(1);
    expect(model.eventTotal).toBe(2);
  });
});

describe('WO-149 卡片牆資料', () => {
  it('卷、章、幕順序與目錄一致，字數含幕、不含標題', () => {
    const model = buildOverviewModel(sampleNodes(), buildEventIndex([], sampleNodes()), createOutlineMemo());
    expect(model.sections.map((section) => section.id)).toEqual(['v1', 'v2']);
    expect(model.chapterIds).toEqual(['c1', 'c2', 'c3']);
    const c1 = model.sections[0]!.chapters[0]!;
    expect(c1.scenes.map((scene) => scene.id)).toEqual(['s1', 's2']);
    expect(c1.words).toBeGreaterThan(c1.scenes.reduce((sum, scene) => sum + scene.words, 0));
    expect(model.sections[0]?.words).toBe(model.sections[0]!.chapters.reduce((sum, chapter) => sum + chapter.words, 0));
    expect(model.sections[0]?.chapterCount).toBe(2);
  });

  it('卷的收合與目錄 expanded 無關（v1 目錄收合，章仍都在）', () => {
    const model = buildOverviewModel(sampleNodes(), buildEventIndex([], sampleNodes()));
    expect(model.sections[0]?.chapters.length).toBe(2);
  });

  it('摘要：自寫優先，沒有顯示開頭預覽，都沒有為 empty', () => {
    const model = buildOverviewModel(sampleNodes(), buildEventIndex([], sampleNodes()));
    const [c1, c2] = model.sections[0]!.chapters;
    expect(c1!.summary).toEqual({ kind: 'own', text: '主角醒來' });
    expect(c2!.summary.kind).toBe('preview');
    expect(model.sections[1]!.chapters[0]!.summary.kind).toBe('empty');
  });

  it('已刪章不出現（樹裡沒有就沒有）', () => {
    const nodes = sampleNodes();
    nodes[0]!.children = nodes[0]!.children!.filter((node) => node.id !== 'c2');
    expect(buildOverviewModel(nodes, buildEventIndex([], nodes)).chapterIds).toEqual(['c1', 'c3']);
  });

  it('單篇稿只有一張卡；沒有章時 noChapters 為真', () => {
    const single = [{ id: 'only', type: 'file' as const, title: '單篇', content: '字' }];
    const model = buildOverviewModel(single, buildEventIndex([], single));
    expect(model.chapterCount).toBe(1);
    expect(model.sections[0]?.kind).toBe('loose');
    expect(buildOverviewModel([], buildEventIndex([], [])).noChapters).toBe(true);
    const onlyVolume = [{ id: 'v', type: 'folder' as const, title: '空卷', children: [] }];
    expect(buildOverviewModel(onlyVolume, buildEventIndex([], onlyVolume)).noChapters).toBe(true);
  });

  it('沒有任何事件時 eventTotal 為 0', () => {
    expect(buildOverviewModel(sampleNodes(), buildEventIndex([], sampleNodes())).eventTotal).toBe(0);
  });
});

describe('WO-149 面板三段', () => {
  const nodes = sampleNodes();
  const cards = [
    eventCard('a', { timelineOrder: 1, chapterId: 'c1' }),
    eventCard('b', { timelineOrder: 2, chapterId: 'c2' }),
    eventCard('c', { timelineOrder: 3, chapterId: null }),
  ];

  it('已連到這章／還沒連／連在其他章', () => {
    const sections = buildPanelSections(buildEventIndex(cards, nodes), 'c1');
    expect(sections.linked.map((event) => event.id)).toEqual(['a']);
    expect(sections.unlinked.map((event) => event.id)).toEqual(['c']);
    expect(sections.other.map((item) => [item.event.id, item.chapterId])).toEqual([['b', 'c2']]);
  });
});

describe('WO-149 連結變更與驗證', () => {
  const nodes = sampleNodes();
  const cards = [
    eventCard('a', { timelineOrder: 1, chapterId: 'c1' }),
    eventCard('b', { timelineOrder: 2, chapterId: null }),
  ];

  it('連到這章、取消連結、移到這章各產生正確 chapterId 與快照', () => {
    expect(planLink(cards, nodes, 'b', 'c2')).toEqual({
      ok: true,
      patch: { chapterId: 'c2' },
      snapshot: { cardId: 'b', before: null, after: 'c2', kind: 'link' },
    });
    expect(planLink(cards, nodes, 'a', null)).toEqual({
      ok: true,
      patch: { chapterId: null },
      snapshot: { cardId: 'a', before: 'c1', after: null, kind: 'unlink' },
    });
    expect(planLink(cards, nodes, 'a', 'c3')).toEqual({
      ok: true,
      patch: { chapterId: 'c3' },
      snapshot: { cardId: 'a', before: 'c1', after: 'c3', kind: 'move' },
    });
  });

  it('不得連到卷或幕；目標章不存在拒絕', () => {
    expect(planLink(cards, nodes, 'b', 'v1')).toEqual({ ok: false, reason: 'chapter-missing' });
    expect(planLink(cards, nodes, 'b', 's1')).toEqual({ ok: false, reason: 'chapter-missing' });
    expect(planLink(cards, nodes, 'b', 'gone')).toEqual({ ok: false, reason: 'chapter-missing' });
  });

  it('找不到事件或沒有變化時拒絕', () => {
    expect(planLink(cards, nodes, 'zzz', 'c1')).toEqual({ ok: false, reason: 'no-event' });
    expect(planLink(cards, nodes, 'a', 'c1')).toEqual({ ok: false, reason: 'unchanged' });
  });

  it('一個事件不會同時出現在兩章（連結後 index 只在新章）', () => {
    const moved = cards.map((card) => (card.id === 'a' ? { ...card, chapterId: 'c3' } : card));
    const index = buildEventIndex(moved, nodes);
    const appearances = [...index.byChapter.values()].flat().filter((event) => event.id === 'a');
    expect(appearances).toHaveLength(1);
    expect(index.byChapter.get('c3')?.[0]?.id).toBe('a');
    expect(index.byChapter.get('c1')).toBeUndefined();
  });
});

describe('WO-149 復原', () => {
  const nodes = sampleNodes();
  const before = [eventCard('a', { timelineOrder: 1, chapterId: 'c1' })];
  const plan = planLink(before, nodes, 'a', 'c3');
  if (!plan.ok) throw new Error('fixture');
  const afterCards = [eventCard('a', { timelineOrder: 1, chapterId: 'c3' })];

  it('移到這章後復原回到原章', () => {
    expect(resolveUndo(afterCards, nodes, plan.snapshot)).toEqual({ action: 'restore', chapterId: 'c1', notice: null });
  });

  it('原章已刪：改回未連並提示', () => {
    const withoutC1 = sampleNodes();
    withoutC1[0]!.children = withoutC1[0]!.children!.filter((node) => node.id !== 'c1');
    expect(resolveUndo(afterCards, withoutC1, plan.snapshot)).toEqual({
      action: 'restore',
      chapterId: null,
      notice: 'origin-gone',
    });
  });

  it('期間事件被別處改過：放棄，不覆蓋較新的修改', () => {
    const changed = [eventCard('a', { timelineOrder: 1, chapterId: 'c2' })];
    expect(resolveUndo(changed, nodes, plan.snapshot)).toEqual({ action: 'abandon', reason: 'changed' });
  });

  it('事件已被刪：放棄', () => {
    expect(resolveUndo([], nodes, plan.snapshot)).toEqual({ action: 'abandon', reason: 'missing' });
  });

  it('取消連結後復原回到原章；連到這章後復原回未連', () => {
    const unlink = planLink(before, nodes, 'a', null);
    if (!unlink.ok) throw new Error('fixture');
    expect(resolveUndo([eventCard('a', { timelineOrder: 1, chapterId: null })], nodes, unlink.snapshot)).toEqual({
      action: 'restore',
      chapterId: 'c1',
      notice: null,
    });
    const link = planLink([eventCard('b', { timelineOrder: 1 })], nodes, 'b', 'c2');
    if (!link.ok) throw new Error('fixture');
    expect(resolveUndo([eventCard('b', { timelineOrder: 1, chapterId: 'c2' })], nodes, link.snapshot)).toEqual({
      action: 'restore',
      chapterId: null,
      notice: null,
    });
  });
});

describe('WO-149 上次寫到這裡', () => {
  const nodes = sampleNodes();
  it('章直接用；幕取所屬章；卷與不存在的節點略過；都沒有回 null', () => {
    expect(resolveLastPlaceChapter(nodes, ['c2'])).toBe('c2');
    expect(resolveLastPlaceChapter(nodes, ['s2'])).toBe('c1');
    expect(resolveLastPlaceChapter(nodes, ['v1', 'c3'])).toBe('c3');
    expect(resolveLastPlaceChapter(nodes, ['gone', null, undefined, 's1'])).toBe('c1');
    expect(resolveLastPlaceChapter(nodes, [])).toBeNull();
    expect(resolveLastPlaceChapter(nodes, ['nope'])).toBeNull();
  });
});

describe('WO-149 效能（寬鬆門檻）', () => {
  it('約 200 章含幕、數十個事件，模型建立遠在門檻內', () => {
    const nodes = longNodes(200);
    const cards = longEvents(200);
    const started = performance.now();
    const index = buildEventIndex(cards, nodes);
    const model = buildOverviewModel(nodes, index, createOutlineMemo());
    const elapsed = performance.now() - started;
    expect(model.chapterCount).toBe(200);
    expect(index.total).toBe(50);
    expect(elapsed).toBeLessThan(2000);
  });

  it('同一份記憶下第二次建立不重算字數', () => {
    const nodes = longNodes(50);
    let counts = 0;
    const memo = createOutlineMemo((text) => {
      counts += 1;
      return text.length;
    });
    const index = buildEventIndex([], nodes);
    buildOverviewModel(nodes, index, memo);
    const first = counts;
    buildOverviewModel(nodes, index, memo);
    expect(counts).toBe(first);
  });
});
