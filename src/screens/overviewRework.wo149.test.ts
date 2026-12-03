import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_CARDS } from '../data/demoCards';
import { CATEGORY_TIMELINE } from '../domain/cardCategories';
import { createOutlineMemo } from '../domain/chapterOutline';
import { buildEventIndex, buildOverviewModel } from '../domain/overview';
import { sampleNodes } from '../domain/testing/overviewFixture';
import { applyChapterLink } from '../state/overviewLink';
import { getProjectCards, reduce } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { selectCards } from './overviewCards';
import {
  anchorForOpen,
  findTopChapterId,
  planEntry,
  type ChapterCardRect,
  type EntrySection,
} from './overviewEntry';
import { defaultOverviewPrefs, loadOverviewPrefs, saveOverviewPrefs, type OverviewPrefs } from './overviewPrefs';

/**
 * WO-149 返工 1 的回歸測試。
 *
 * 涵蓋層級（老實說明）：本機沒有 Chromium、也沒有 jsdom，所以這裡測的是
 * 「純函式／reducer／偏好存取」這一層：把畫面的決策（最上方章怎麼算、離頁前存什麼 anchor、
 * 進頁怎麼定位與展開收合卷、事件卡清單與連結的送出檢查）抽成純函式後，直接餵資料驗證。
 * 做不到的層級：真的捲動 DOM、真的點擊、offsetTop 實際量測、`requestAnimationFrame` 後的實際捲動位置。
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

function sectionsOf(): EntrySection[] {
  const model = buildOverviewModel(sampleNodes(), buildEventIndex([], sampleNodes()), createOutlineMemo());
  return model.sections.map((section) => ({ id: section.id, chapterIds: section.chapters.map((c) => c.id) }));
}

function memoryStore() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function prefs(over: Partial<OverviewPrefs>): OverviewPrefs {
  return { ...defaultOverviewPrefs(), ...over };
}

describe('必修 2：最上方章的純函式', () => {
  const rects: ChapterCardRect[] = [
    { id: 'c1', offsetTop: 0, offsetHeight: 200 },
    { id: 'c2', offsetTop: 200, offsetHeight: 200 },
    { id: 'c3', offsetTop: 420, offsetHeight: 200 },
  ];

  it('第一個 offsetTop + offsetHeight > scrollTop + 8 的章', () => {
    expect(findTopChapterId(rects, 0)).toBe('c1');
    expect(findTopChapterId(rects, 191)).toBe('c1'); // 200 > 199
    expect(findTopChapterId(rects, 192)).toBe('c2'); // 200 > 200 不成立，要嚴格大於
    expect(findTopChapterId(rects, 193)).toBe('c2');
    expect(findTopChapterId(rects, 430)).toBe('c3');
  });

  it('沒有章卡或捲過頭回 null', () => {
    expect(findTopChapterId([], 0)).toBeNull();
    expect(findTopChapterId(rects, 5000)).toBeNull();
  });

  it('anchorForOpen：當下量到的優先，量不到才用舊記憶', () => {
    expect(anchorForOpen(rects, 430, 'c1')).toBe('c3');
    expect(anchorForOpen(null, 0, 'c1')).toBe('c1');
    expect(anchorForOpen([], 0, 'c2')).toBe('c2');
    expect(anchorForOpen(rects, 5000, null)).toBeNull();
  });
});

describe('必修 1：進頁定位（planEntry）', () => {
  const sections = sectionsOf();

  it('測試稿結構：兩卷三章', () => {
    expect(sections).toEqual([
      { id: 'v1', chapterIds: ['c1', 'c2'] },
      { id: 'v2', chapterIds: ['c3'] },
    ]);
  });

  it('上次寫作章在收合卷：只展開那一卷，其他收合的卷維持收合', () => {
    const plan = planEntry(prefs({ collapsed: ['v1', 'v2'] }), sections, 'c3');
    expect(plan.target).toBe('c3');
    expect(plan.block).toBe('center');
    expect(plan.expandedSectionIds).toEqual(['v2']);
    expect(plan.prefs.collapsed).toEqual(['v1']);
    expect(plan.changed).toBe(true);
  });

  it('上次寫作章不在任何收合卷：收合清單不變', () => {
    const plan = planEntry(prefs({ collapsed: ['v1'] }), sections, 'c3');
    expect(plan.target).toBe('c3');
    expect(plan.expandedSectionIds).toEqual([]);
    expect(plan.prefs.collapsed).toEqual(['v1']);
    expect(plan.changed).toBe(false);
  });

  it('章在未收合卷：不變', () => {
    const plan = planEntry(prefs({ collapsed: ['v2'] }), sections, 'c1');
    expect(plan.expandedSectionIds).toEqual([]);
    expect(plan.prefs.collapsed).toEqual(['v2']);
  });

  it('找不到上次寫作章：不展開任何卷、沒有目標', () => {
    const plan = planEntry(prefs({ collapsed: ['v1', 'v2'] }), sections, null);
    expect(plan.target).toBeNull();
    expect(plan.expandedSectionIds).toEqual([]);
    expect(plan.prefs.collapsed).toEqual(['v1', 'v2']);
    expect(planEntry(prefs({ collapsed: ['v1'] }), sections, 'gone').prefs.collapsed).toEqual(['v1']);
  });

  it('anchor 在收合卷：展開該卷、捲到 anchor（start）；用一次就清掉', () => {
    const plan = planEntry(prefs({ collapsed: ['v2'], anchor: 'c3' }), sections, 'c1');
    expect(plan.target).toBe('c3');
    expect(plan.block).toBe('start');
    expect(plan.expandedSectionIds).toEqual(['v2']);
    expect(plan.prefs.collapsed).toEqual([]);
    expect(plan.prefs.anchor).toBeNull();
  });

  it('anchor 對應的章已不存在：退回上次寫到這裡', () => {
    const plan = planEntry(prefs({ collapsed: ['v1'], anchor: 'gone' }), sections, 'c2');
    expect(plan.target).toBe('c2');
    expect(plan.block).toBe('center');
    expect(plan.expandedSectionIds).toEqual(['v1']);
    expect(plan.prefs.anchor).toBeNull();
  });

  it('返工 2：anchor 在第一卷、上次寫作章在收合的第二卷 → 兩卷都展開，target 是 anchor、block 是 start', () => {
    const plan = planEntry(prefs({ collapsed: ['v2'], anchor: 'c1' }), sections, 'c3');
    expect(plan.target).toBe('c1');
    expect(plan.block).toBe('start');
    expect(plan.expandedSectionIds).toEqual(['v2']);
    expect(plan.prefs.collapsed).toEqual([]);
    expect(plan.prefs.anchor).toBeNull();
    expect(plan.changed).toBe(true);
  });

  it('返工 2：anchor 與上次寫作章各在不同的收合卷 → 兩卷都展開，其餘維持', () => {
    const plan = planEntry(prefs({ collapsed: ['v1', 'v2'], anchor: 'c1' }), sections, 'c3');
    expect(plan.target).toBe('c1');
    expect(plan.block).toBe('start');
    expect([...plan.expandedSectionIds].sort()).toEqual(['v1', 'v2']);
    expect(plan.prefs.collapsed).toEqual([]);
    expect(plan.changed).toBe(true);
  });

  it('返工 2：anchor 與上次寫作章在同一卷 → 只展開該卷，其他收合卷不動', () => {
    const plan = planEntry(prefs({ collapsed: ['v1', 'v2'], anchor: 'c1' }), sections, 'c2');
    expect(plan.target).toBe('c1');
    expect(plan.expandedSectionIds).toEqual(['v1']);
    expect(plan.prefs.collapsed).toEqual(['v2']);
  });

  it('返工 2：anchor 在未收合卷、上次寫作章在未收合卷 → 收合清單不變；有 anchor 仍 changed', () => {
    const plan = planEntry(prefs({ collapsed: [], anchor: 'c1' }), sections, 'c3');
    expect(plan.expandedSectionIds).toEqual([]);
    expect(plan.prefs.collapsed).toEqual([]);
    expect(plan.changed).toBe(true);
    const none = planEntry(prefs({ collapsed: [] }), sections, 'c3');
    expect(none.changed).toBe(false);
  });

  it('返工 2：沒有 anchor、上次寫作章在收合卷 → 展開該卷、置中（行為不變）', () => {
    const plan = planEntry(prefs({ collapsed: ['v1', 'v2'] }), sections, 'c1');
    expect(plan.target).toBe('c1');
    expect(plan.block).toBe('center');
    expect(plan.expandedSectionIds).toEqual(['v1']);
    expect(plan.prefs.collapsed).toEqual(['v2']);
  });

  it('返工 2：anchor 無效退回上次寫作章；卷展開後「上次寫到這裡」只看 lastPlaceId', () => {
    const plan = planEntry(prefs({ collapsed: ['v1', 'v2'], anchor: 'gone' }), sections, 'c3');
    expect(plan.target).toBe('c3');
    expect(plan.block).toBe('center');
    expect(plan.expandedSectionIds).toEqual(['v2']);
    const screen = read('./OverviewScreen.tsx');
    expect(screen).toMatch(/lastPlaceId/);
  });

  it('只動俯瞰偏好：不改傳入的物件', () => {
    const input = prefs({ collapsed: ['v2'] });
    planEntry(input, sections, 'c3');
    expect(input.collapsed).toEqual(['v2']);
  });

  it('畫面接線：進頁不呼叫 toggleNode、不碰目錄 expanded；onScroll 與 openNode 共用同一個純函式', () => {
    const screen = read('./OverviewScreen.tsx');
    expect(screen).not.toMatch(/toggleNode|\.expanded/);
    expect(screen).toContain('planEntry(');
    expect(screen.match(/anchorForOpen\(/g)?.length).toBe(2);
    expect(screen).not.toMatch(/updatePrefs\(\{ \.\.\.prefsRef\.current, anchor: topChapterRef\.current \}\)/);
  });
});

describe('回歸測試 1：捲到一章後（尚未過 150 毫秒）直接點章名進寫作，再返回', () => {
  it('存下當下最上方章；返回時定位到該章，並展開收合卷', () => {
    const sections = sectionsOf();
    const store = memoryStore();
    // 使用者先把第二卷收合過，後來又手動展開看第三章（目前偏好：只收合第一卷）。
    saveOverviewPrefs(store, 'book-1', prefs({ collapsed: ['v1'] }));

    // 捲動位置落在第二卷的第三章；150 毫秒的延遲更新還沒跑，記憶值還是舊的 c2。
    const rects: ChapterCardRect[] = [
      { id: 'c3', offsetTop: 0, offsetHeight: 220 },
    ];
    const staleRemembered = 'c2';
    const anchor = anchorForOpen(rects, 100, staleRemembered);
    expect(anchor).toBe('c3');
    expect(anchor).not.toBe(staleRemembered);
    expect(anchor).not.toBeNull();

    // openNode 存 anchor（與畫面相同的偏好存法）。離頁後偏好留在本機。
    saveOverviewPrefs(store, 'book-1', { ...loadOverviewPrefs(store, 'book-1'), anchor });
    expect(loadOverviewPrefs(store, 'book-1').anchor).toBe('c3');

    // 這段時間使用者也在寫作頁把第二卷收合了（俯瞰偏好）。
    saveOverviewPrefs(store, 'book-1', { ...loadOverviewPrefs(store, 'book-1'), collapsed: ['v1', 'v2'] });

    // 返回俯瞰：定位到 c3、展開 v2，也展開上次寫作章 c1 所在的 v1；anchor 用一次就清。
    const plan = planEntry(loadOverviewPrefs(store, 'book-1'), sections, 'c1');
    expect(plan.target).toBe('c3');
    expect(plan.block).toBe('start');
    // 上次寫作章 c1 在 v1，所以 v1 也要展開（返工 2）；舊預期 ['v1'] 是把「上次寫作卷維持收合」鎖成預期，已不正確。
    expect(plan.prefs.collapsed).toEqual([]);
    saveOverviewPrefs(store, 'book-1', plan.prefs);
    expect(loadOverviewPrefs(store, 'book-1').anchor).toBeNull();

    // 再進一次（沒有 anchor）：改用上次寫到這裡，不會又重複用舊 anchor。
    const again = planEntry(loadOverviewPrefs(store, 'book-1'), sections, 'c1');
    expect(again.target).toBe('c1');
    expect(again.block).toBe('center');
  });

  it('量不到 DOM 時才退回舊記憶；使用者之後自己收合的卷不會又被展開（entry 只算一次）', () => {
    expect(anchorForOpen(null, 0, 'c2')).toBe('c2');
    const screen = read('./OverviewScreen.tsx');
    // entry 只在 useState 初始化算一次，掛載後的收合動作只走 toggleCollapsed。
    expect(screen).toMatch(/const \[entry\] = useState\(/);
    expect(screen).toContain('toggleCollapsed(prefsRef.current, id)');
  });
});

describe('必修 1：經典深藍的「上次寫到這裡」是金框，其他主題外觀字面不變', () => {
  const css = read('./overviewScreen.css');
  const global = read('../styles/global.css');

  it('原本的規則一字不動（森林綠、青瓷維持與樣品相同）', () => {
    expect(css).toContain(
      '.overview-card.is-last-place {\n  border-color: var(--final);\n  box-shadow: 0 0 0 2px var(--final);\n}',
    );
    expect(css).toContain(
      '.overview-last-tag {\n  align-self: flex-start;\n  padding: 1px 8px;\n  border-radius: 999px;\n  background: var(--final);\n  color: var(--on-accent);\n  font-size: 0.75rem;\n  font-weight: 600;\n}',
    );
  });

  it('經典深藍另有覆蓋規則，用金色變數', () => {
    expect(css).toContain(
      '[data-theme="classic"] .overview-card.is-last-place {\n  border-color: var(--last-place);\n  box-shadow: 0 0 0 2px var(--last-place);\n}',
    );
    expect(css).toContain('[data-theme="classic"] .overview-last-tag {\n  background: var(--last-place);\n}');
    // 只有 classic 有覆蓋；沒有為森林綠、青瓷另寫。
    expect(css).not.toMatch(/\[data-theme="(forest|celadon)"\] \.overview-(card|last)/);
  });

  it('--last-place 是金色 #E3C26F；--final 本身不動（經典深藍仍是綠）', () => {
    expect(global).toMatch(/--last-place: #E3C26F;/);
    const classic = global.match(/\[data-theme="classic"\] \{[^}]*\}/)![0];
    expect(classic).toContain('--final: #06D6A0;');
    expect(global.match(/--final: #E3C26F;/g)?.length).toBe(2);
  });
});

describe('必修 3 與回歸測試 2：刪除範例事件後的俯瞰', () => {
  const GONE = '40000000-0000-4000-8000-000000000001';

  function fogProject(state: ReturnType<typeof demoFixtureState>) {
    return state.projects.find((project) => project.id === 'fog')!;
  }

  it('刪掉預設事件後，俯瞰事件清單不再有它；總數與卷標題統計正確', () => {
    let state = demoFixtureState(new Date('2026-12-02T09:00:00Z'));
    const before = selectCards(fogProject(state), state);
    expect(before.some((card) => card.id === GONE)).toBe(true);
    const timelineBefore = before.filter((card) => card.category === CATEGORY_TIMELINE).length;
    expect(timelineBefore).toBeGreaterThan(0);

    state = reduce(state, { type: 'delete-card', projectId: 'fog', cardId: GONE });
    const project = fogProject(state);
    const after = selectCards(project, state);
    expect(after.some((card) => card.id === GONE)).toBe(false);

    const index = buildEventIndex(after, project.nodes);
    expect(index.events.some((event) => event.id === GONE)).toBe(false);
    expect(index.total).toBe(timelineBefore - 1);
    const model = buildOverviewModel(project.nodes, index, createOutlineMemo());
    expect(model.eventTotal).toBe(timelineBefore - 1);
    expect(model.sections.reduce((sum, section) => sum + section.eventCount, 0)).toBeLessThanOrEqual(timelineBefore - 1);
  });

  it('語意：cards 是空陣列＝使用者刪光了（不補回）；cards 是 undefined＝尚未物化（用 DEMO_CARDS 唯讀）', () => {
    const state = demoFixtureState(new Date('2026-12-02T09:00:00Z'));
    const project = fogProject(state);
    expect(selectCards({ ...project, cards: [] }, state)).toEqual([]);
    expect(selectCards({ ...project, cards: undefined }, state)).toBe(DEMO_CARDS);
    // 只刪一張後不會因為「長度 > 0」又補回其他已刪的卡
    let next = reduce(state, { type: 'delete-card', projectId: 'fog', cardId: GONE });
    next = reduce(next, {
      type: 'delete-card',
      projectId: 'fog',
      cardId: '40000000-0000-4000-8000-000000000002',
    });
    const ids = selectCards(fogProject(next), next).map((card) => card.id);
    expect(ids).not.toContain(GONE);
    expect(ids).not.toContain('40000000-0000-4000-8000-000000000002');
  });

  it('「連到這章」：卡不在 store 就不呼叫 updateCard、不回報成功', () => {
    const state = demoFixtureState(new Date('2026-12-02T09:00:00Z'));
    const gone = reduce(state, { type: 'delete-card', projectId: 'fog', cardId: GONE });
    const project = fogProject(gone);
    const updateCard = vi.fn();
    // 舊畫面清單（還含已刪的預設卡）+ store 目前的卡片：必須擋下
    const staleCards = DEMO_CARDS;
    const blocked = applyChapterLink(
      { updateCard },
      'fog',
      staleCards,
      project.nodes,
      GONE,
      'ch-1',
      undefined,
      getProjectCards(gone, 'fog'),
    );
    expect(blocked).toEqual({ ok: false, reason: 'card-missing' });
    expect(updateCard).not.toHaveBeenCalled();

    // 畫面清單已是 store 真相：planLink 就找不到事件，同樣不送出
    const fresh = applyChapterLink(
      { updateCard },
      'fog',
      selectCards(project, gone),
      project.nodes,
      GONE,
      'ch-1',
      undefined,
      getProjectCards(gone, 'fog'),
    );
    expect(fresh.ok).toBe(false);
    expect(updateCard).not.toHaveBeenCalled();
  });

  it('卡還在時照常連結（只走 updateCard），並真的寫進 store', () => {
    const state = demoFixtureState(new Date('2026-12-02T09:00:00Z'));
    const project = fogProject(state);
    const updateCard = vi.fn();
    const plan = applyChapterLink(
      { updateCard },
      'fog',
      selectCards(project, state),
      project.nodes,
      GONE,
      'ch-1',
      undefined,
      getProjectCards(state, 'fog'),
    );
    expect(plan.ok).toBe(true);
    expect(updateCard).toHaveBeenCalledWith('fog', GONE, { chapterId: 'ch-1' });

    const written = reduce(state, { type: 'update-card', projectId: 'fog', cardId: GONE, patch: { chapterId: 'ch-1' } });
    expect(getProjectCards(written, 'fog').find((card) => card.id === GONE)?.chapterId).toBe('ch-1');
  });

  it('畫面接線：失敗時顯示明確提示、不給復原；不新增 action', () => {
    const screen = read('./OverviewScreen.tsx');
    expect(screen).toContain('OVERVIEW_LINK_EVENT_MISSING');
    expect(screen).toContain("plan.reason === 'card-missing'");
    expect(screen).not.toContain('DEMO_CARDS');
    expect(read('./overviewCards.ts')).not.toMatch(/extra/);
  });
});
