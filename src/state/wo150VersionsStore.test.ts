import { describe, expect, it } from 'vitest';
import {
  createManuscriptVersion,
  type ManuscriptVersion,
} from '../domain/manuscriptVersions';
import {
  addProjectAction,
  createChapterVersionActions,
  createState,
  getProjectChapterVersions,
  reduce,
  type Action,
  type SampleState,
} from './sampleStore';

const NOW = new Date('2026-12-03T10:00:00+08:00');
const PROJECT_ID = 'p-1800000000101';

function versionOf(n: number, note = ''): ManuscriptVersion {
  return createManuscriptVersion({
    version_id: `v-${String(n).padStart(5, '0')}`,
    chapter_id: `c-${n}`,
    chapter_title_snapshot: `【範例】第 ${n} 章`,
    content: `【範例】第 ${n} 版`,
    note,
    source: 'manual',
    saved_at_ms: 1_764_000_000_000 + n * 1000,
    sort_order: 0,
  });
}

function setup(count: number, noted = false, persistOk: { value: boolean } = { value: true }) {
  const base = reduce(createState(NOW), addProjectAction(PROJECT_ID, '【範例】版本稿', 'novel', NOW.getTime(), null));
  const versions = Array.from({ length: count }, (_, i) => versionOf(i + 1, noted ? '手寫備註' : ''));
  const holder = {
    state: {
      ...base,
      projects: base.projects.map((p) => ({ ...p, manuscriptVersions: versions })),
    } as SampleState,
  };
  const persisted: number[] = [];
  const actions = createChapterVersionActions({
    getState: () => holder.state,
    dispatch: (action: Action) => {
      holder.state = reduce(holder.state, action);
    },
    persistVersionsState: async (_projectId, next) => {
      persisted.push(getProjectChapterVersions(next, PROJECT_ID).length);
      return persistOk.value;
    },
  });
  return { holder, actions, persisted };
}

const input = (n: number) => ({
  version_id: `v-new-${n}`,
  chapter_id: 'c-new',
  chapter_title_snapshot: '【範例】新章',
  content: '【範例】新的一版',
  note: '',
  saved_at_ms: 1_764_100_000_000 + n,
});

describe('WO-150 全書版本上限接上 store', () => {
  it('未滿：直接存，不問', async () => {
    const { actions, holder } = setup(10);
    const result = await actions.saveChapterVersion(PROJECT_ID, input(1));
    expect(result.kind).toBe('saved');
    expect(getProjectChapterVersions(holder.state, PROJECT_ID)).toHaveLength(11);
  });

  it('全書已滿且沒確認：先問（needs-confirm）、清單與狀態完全不動、也不寫暫存', async () => {
    const { actions, holder, persisted } = setup(200);
    const before = holder.state;
    const result = await actions.saveChapterVersion(PROJECT_ID, input(1));
    expect(result.kind).toBe('needs-confirm');
    expect(result.persisted).toBe(false);
    if (result.kind !== 'needs-confirm') return;
    expect(result.bookEvictions.map((v) => v.version_id)).toEqual(['v-00001']);
    expect(holder.state).toBe(before);
    expect(persisted).toEqual([]);
  });

  it('按確定：清最舊那份後存入並暫存；10 秒內復原把清掉的放回來', async () => {
    const { actions, holder } = setup(200);
    const result = await actions.saveChapterVersion(PROJECT_ID, input(1), { confirmBookEviction: true });
    expect(result.kind).toBe('saved');
    if (result.kind !== 'saved') return;
    expect(result.persisted).toBe(true);
    expect(result.bookEvictedVersions.map((v) => v.version_id)).toEqual(['v-00001']);
    let list = getProjectChapterVersions(holder.state, PROJECT_ID);
    expect(list).toHaveLength(200);
    expect(list.some((v) => v.version_id === 'v-00001')).toBe(false);

    const undone = await actions.restoreEvictedChapterVersions(PROJECT_ID, result.bookEvictedVersions);
    expect(undone).toEqual({ kind: 'restored', persisted: true });
    list = getProjectChapterVersions(holder.state, PROJECT_ID);
    expect(list.some((v) => v.version_id === 'v-00001')).toBe(true);
    expect(list.some((v) => v.version_id === 'v-new-1')).toBe(true);
    expect(list).toHaveLength(201); // 暫時超過，不丟掉任何一份

    const again = await actions.restoreEvictedChapterVersions(PROJECT_ID, result.bookEvictedVersions);
    expect(again.kind).toBe('nothing');
  });

  it('全書都有備註：存不成、blocked-full（全書原因）、一筆都沒少', async () => {
    const { actions, holder } = setup(200, true);
    const before = holder.state;
    const result = await actions.saveChapterVersion(PROJECT_ID, input(1), { confirmBookEviction: true });
    expect(result.kind).toBe('blocked-full');
    if (result.kind !== 'blocked-full') return;
    expect(result.reasonCode).toBe('book-all-noted-full');
    expect(holder.state).toBe(before);
    expect(getProjectChapterVersions(holder.state, PROJECT_ID)).toHaveLength(200);
  });

  it('回到舊版前自動保存：全書已滿也照留，不為騰位丟掉，並標記全書暫時超過', async () => {
    const { actions, holder } = setup(200);
    const result = await actions.saveAutoChapterVersionBeforeRestore(PROJECT_ID, {
      version_id: 'v-auto-1',
      chapter_id: 'c-5',
      chapter_title_snapshot: '【範例】第 5 章',
      content: '【範例】回到舊版之前',
      saved_at_ms: 1_764_100_000_000,
    });
    expect(result.kind).toBe('saved');
    if (result.kind !== 'saved') return;
    expect(result.bookOverLimit).toBe(true);
    const list = getProjectChapterVersions(holder.state, PROJECT_ID);
    expect(list).toHaveLength(201);
    expect(list.some((v) => v.version_id === 'v-auto-1')).toBe(true);
    expect(list.some((v) => v.version_id === 'v-00001')).toBe(true);
  });

  it('復原時暫存失敗：回報 persisted:false（畫面不可說已放回）；再試一次會重新暫存，成功才算數', async () => {
    const persistOk = { value: true };
    const { actions, holder, persisted } = setup(200, false, persistOk);
    const saved = await actions.saveChapterVersion(PROJECT_ID, input(1), { confirmBookEviction: true });
    if (saved.kind !== 'saved') throw new Error('應該存成功');

    persistOk.value = false;
    const failed = await actions.restoreEvictedChapterVersions(PROJECT_ID, saved.bookEvictedVersions);
    expect(failed).toEqual({ kind: 'restored', persisted: false });
    // 已在記憶體裡
    expect(
      getProjectChapterVersions(holder.state, PROJECT_ID).some((v) => v.version_id === 'v-00001'),
    ).toBe(true);

    const before = persisted.length;
    persistOk.value = true;
    const retried = await actions.restoreEvictedChapterVersions(PROJECT_ID, saved.bookEvictedVersions);
    expect(retried).toEqual({ kind: 'nothing', persisted: true });
    expect(persisted.length).toBe(before + 1); // 真的又暫存了一次
  });

  it('兩道上限同時觸發：確認清單含章級與全書兩批，確定後實際只刪列出的那些，復原全部放回', async () => {
    const base = reduce(createState(NOW), addProjectAction(PROJECT_ID, '【範例】兩道', 'novel', NOW.getTime(), null));
    const chapterVersions = Array.from({ length: 20 }, (_, i) =>
      createManuscriptVersion({
        version_id: `v-same-${String(i + 1).padStart(2, '0')}`,
        chapter_id: 'c-same',
        chapter_title_snapshot: '【範例】同一章',
        content: `${'字'.repeat(49_000)}${i}`,
        source: 'manual',
        saved_at_ms: 1_764_000_000_000 + (i + 1) * 1000,
        sort_order: 0,
      }),
    );
    const holder = {
      state: {
        ...base,
        projects: base.projects.map((p) => ({ ...p, manuscriptVersions: chapterVersions })),
      } as SampleState,
    };
    const actions = createChapterVersionActions({
      getState: () => holder.state,
      dispatch: (action: Action) => {
        holder.state = reduce(holder.state, action);
      },
      persistVersionsState: async () => true,
    });
    const longInput = {
      version_id: 'v-new-long',
      chapter_id: 'c-same',
      chapter_title_snapshot: '【範例】同一章',
      content: '新'.repeat(100_000),
      note: '',
      saved_at_ms: 1_764_100_000_000,
    };

    const ask = await actions.saveChapterVersion(PROJECT_ID, longInput);
    expect(ask.kind).toBe('needs-confirm');
    if (ask.kind !== 'needs-confirm') return;
    // 章級那份（最舊）＋全書那份（次舊），逐份列出
    expect(ask.bookEvictions.map((v) => v.version_id)).toEqual(['v-same-01', 'v-same-02']);

    const done = await actions.saveChapterVersion(PROJECT_ID, longInput, { confirmBookEviction: true });
    expect(done.kind).toBe('saved');
    if (done.kind !== 'saved') return;
    // 實際被刪的 = 確認時列出的，不多也不少
    expect(done.bookEvictedVersions.map((v) => v.version_id)).toEqual(['v-same-01', 'v-same-02']);
    let list = getProjectChapterVersions(holder.state, PROJECT_ID);
    expect(list).toHaveLength(19);
    expect(list.some((v) => v.version_id === 'v-same-01')).toBe(false);
    expect(list.some((v) => v.version_id === 'v-same-02')).toBe(false);

    await actions.restoreEvictedChapterVersions(PROJECT_ID, done.bookEvictedVersions);
    list = getProjectChapterVersions(holder.state, PROJECT_ID);
    expect(list.some((v) => v.version_id === 'v-same-01')).toBe(true);
    expect(list.some((v) => v.version_id === 'v-same-02')).toBe(true);
  });

  it('開啟已超過上限的舊稿不批次刪：讀取清單維持原樣', () => {
    const { holder } = setup(230);
    expect(getProjectChapterVersions(holder.state, PROJECT_ID)).toHaveLength(230);
  });
});
