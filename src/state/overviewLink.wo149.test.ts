import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import type { FileCard } from '../db/projectFile';
import { CATEGORY_TIMELINE } from '../domain/cardCategories';
import { buildEventIndex } from '../domain/overview';
import { buildTimelineModel } from '../domain/timeline';
import { applyChapterLink, applyUndoLink, syncDraftChapterId } from './overviewLink';
import { getCardDraft, resetNavMemoryCache, saveCardDraft } from './navMemory';
import { getProjectCards, reduce, type SampleState } from './sampleStore';
import { demoFixtureState } from './testing/sampleFixture';

/**
 * WO-149 第 2 段：俯瞰改連結與時間軸模型同步、事件卡草稿、復原。
 * 全部用程式組出的【範例】資料，走 reducer 的 `update-card`（與時間軸事件卡同一條寫入路徑）。
 */

const BOOK = 'p-overview-149';

function nodes(): ChapterNode[] {
  return [
    {
      id: 'vol-1',
      type: 'folder',
      title: '【範例】第一卷',
      expanded: true,
      children: [
        { id: 'ch-1', type: 'file', title: '第一章　清晨的書房', content: '正文一' },
        { id: 'ch-2', type: 'file', title: '第二章　偵探上岸', content: '正文二', children: [{ id: 'sc-1', type: 'scene', title: '第一幕', content: '' }] },
      ],
    },
    { id: 'vol-2', type: 'folder', title: '【範例】第二卷', children: [{ id: 'ch-3', type: 'file', title: '第三章　十年前的火', content: '正文三' }] },
  ];
}

function event(id: string, order: number, chapterId: string | null): FileCard {
  return {
    id,
    parent_id: null,
    category: CATEGORY_TIMELINE,
    title: `【範例】事件 ${id}`,
    content: '',
    color: '#3C3F41',
    is_collapsed: 0,
    sort_order: order,
    timelineOrder: order,
    storyTime: '',
    chapterId,
  };
}

function makeStore() {
  let state: SampleState = demoFixtureState(new Date('2026-12-02T09:00:00Z'));
  state = reduce(state, { type: 'add-project', id: BOOK, title: '【範例】俯瞰稿', shape: 'novel' });
  state = reduce(state, { type: 'set-nodes', projectId: BOOK, nodes: nodes() });
  state = reduce(state, {
    type: 'set-cards',
    projectId: BOOK,
    cards: [event('ev-1', 1, 'ch-1'), event('ev-2', 2, null), event('ev-3', 3, 'ch-2')],
  });
  return {
    get state() {
      return state;
    },
    actions: {
      updateCard: (projectId: string, cardId: string, patch: { chapterId: string | null }) => {
        state = reduce(state, { type: 'update-card', projectId, cardId, patch });
      },
    },
    cards: () => getProjectCards(state, BOOK),
    nodes: () => state.projects.find((project) => project.id === BOOK)!.nodes,
  };
}

describe('WO-149 俯瞰連結與時間軸同步', () => {
  beforeEach(() => resetNavMemoryCache());
  afterEach(() => resetNavMemoryCache());

  it('俯瞰連到這章後，時間軸模型立刻反映；取消連結、移到這章亦然', () => {
    const store = makeStore();
    const link = applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-2', 'ch-3');
    expect(link.ok).toBe(true);
    let model = buildTimelineModel(store.cards(), store.nodes());
    expect(model.chapterSections.find((section) => section.chapter.id === 'ch-3')?.events.map((e) => e.id)).toEqual(['ev-2']);
    expect(model.unassignedEvents).toHaveLength(0);

    applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-1', null);
    model = buildTimelineModel(store.cards(), store.nodes());
    expect(model.unassignedEvents.map((e) => e.id)).toEqual(['ev-1']);

    applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-3', 'ch-1');
    const index = buildEventIndex(store.cards(), store.nodes());
    expect(index.byChapter.get('ch-1')?.map((e) => e.id)).toEqual(['ev-3']);
    expect(index.byChapter.get('ch-2')).toBeUndefined();
  });

  it('反向：時間軸事件卡改連結（update-card）後，俯瞰的對應表立刻跟著變', () => {
    const store = makeStore();
    store.actions.updateCard(BOOK, 'ev-2', { chapterId: 'ch-2' });
    const index = buildEventIndex(store.cards(), store.nodes());
    expect(index.byChapter.get('ch-2')?.map((e) => e.id)).toEqual(['ev-2', 'ev-3']);
    expect(index.unlinked).toHaveLength(0);
  });

  it('連到卷、連到幕、連到不存在的章都被拒絕，卡片不變', () => {
    const store = makeStore();
    const before = store.cards();
    for (const target of ['vol-1', 'sc-1', 'ghost']) {
      const plan = applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-2', target);
      expect(plan).toEqual({ ok: false, reason: 'chapter-missing' });
    }
    expect(store.cards()).toBe(before);
  });

  it('不是事件的卡（其他分類）也拒絕', () => {
    const store = makeStore();
    const plan = applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'not-there', 'ch-1');
    expect(plan).toEqual({ ok: false, reason: 'no-event' });
  });

  it('事件卡有未存草稿時，草稿的連章同步成最新連結；沒有草稿不新增草稿', () => {
    const store = makeStore();
    saveCardDraft(BOOK, 'ev-2', { title: '編輯中的標題', content: '', color: '#3C3F41', storyTime: '傍晚', chapterId: null });
    applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-2', 'ch-3');
    expect(getCardDraft(BOOK, 'ev-2')).toMatchObject({ title: '編輯中的標題', storyTime: '傍晚', chapterId: 'ch-3' });

    applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-1', 'ch-3');
    expect(getCardDraft(BOOK, 'ev-1')).toBeNull();
    expect(syncDraftChapterId(BOOK, 'ev-1', 'ch-1')).toBe(false);
  });

  it('復原也會同步草稿', () => {
    const store = makeStore();
    saveCardDraft(BOOK, 'ev-1', { title: 't', content: '', color: '#3C3F41', chapterId: 'ch-1' });
    const plan = applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-1', 'ch-3');
    if (!plan.ok) throw new Error('fixture');
    expect(getCardDraft(BOOK, 'ev-1')?.chapterId).toBe('ch-3');
    const decision = applyUndoLink(store.actions, BOOK, store.cards(), store.nodes(), plan.snapshot);
    expect(decision).toEqual({ action: 'restore', chapterId: 'ch-1', notice: null });
    expect(store.cards().find((card) => card.id === 'ev-1')?.chapterId).toBe('ch-1');
    expect(getCardDraft(BOOK, 'ev-1')?.chapterId).toBe('ch-1');
  });

  it('復原：期間被別處改過就放棄，不覆蓋較新的修改', () => {
    const store = makeStore();
    const plan = applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-1', 'ch-3');
    if (!plan.ok) throw new Error('fixture');
    store.actions.updateCard(BOOK, 'ev-1', { chapterId: 'ch-2' });
    const decision = applyUndoLink(store.actions, BOOK, store.cards(), store.nodes(), plan.snapshot);
    expect(decision).toEqual({ action: 'abandon', reason: 'changed' });
    expect(store.cards().find((card) => card.id === 'ev-1')?.chapterId).toBe('ch-2');
  });

  it('復原：原章已刪時改回未連並帶提示', () => {
    const store = makeStore();
    const plan = applyChapterLink(store.actions, BOOK, store.cards(), store.nodes(), 'ev-1', 'ch-3');
    if (!plan.ok) throw new Error('fixture');
    const withoutCh1 = nodes();
    withoutCh1[0]!.children = withoutCh1[0]!.children!.filter((node) => node.id !== 'ch-1');
    const decision = applyUndoLink(store.actions, BOOK, store.cards(), withoutCh1, plan.snapshot);
    expect(decision).toEqual({ action: 'restore', chapterId: null, notice: 'origin-gone' });
    expect(store.cards().find((card) => card.id === 'ev-1')?.chapterId).toBeNull();
  });
});
