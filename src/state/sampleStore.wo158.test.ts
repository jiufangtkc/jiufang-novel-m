import { describe, expect, it } from 'vitest';
import { createManuscriptVersion, type ManuscriptVersion } from '../domain/manuscriptVersions';
import {
  ACTION_MARK,
  addProjectAction,
  createState,
  getProjectChapterVersions,
  reduce,
  type Action,
  type ActionMark,
  type SampleState,
} from './sampleStore';
import { demoFixtureState } from './testing/sampleFixture';

/**
 * WO-158 第 2 段：每個動作都要分類（會不會改到稿子）。
 * 只用範例書與程式產生的假資料，不碰真書稿。
 */

const NOW = new Date('2026-12-05T10:00:00+08:00');

// ── 1. 漏標會讓型別檢查（tsc）失敗 ──────────────────────────────────────────

type MarkTable = Record<Action['type'], ActionMark>;

// 正向對照：完整的表可以指定給「每個動作都要分類」的型別。
const completeTable: MarkTable = ACTION_MARK;

// 少一個動作的表：下面那行必須報錯。若哪天檢查失效（不再報錯），tsc 會因為
// 多餘的忽略指令而失敗，等於提醒我們分類表的把關壞了。
const missingOne: Omit<typeof ACTION_MARK, 'toast'> = ACTION_MARK;
// @ts-expect-error 少了 toast，不能當成完整的分類表
const incompleteTable: MarkTable = missingOne;

// 分類為 'project' 的動作，型別上一定自帶 projectId（reduce 才有東西可標記）。
type ProjectMarkedType = {
  [K in keyof typeof ACTION_MARK]: (typeof ACTION_MARK)[K] extends 'project' ? K : never;
}[keyof typeof ACTION_MARK];
const projectMarkedHaveProjectId: Extract<Action, { type: ProjectMarkedType }> extends {
  projectId: string;
}
  ? true
  : never = true;

// ── 2. 分類表的鍵值剛好等於全部動作型別（執行期）──────────────────────────────
// 這份清單用 Record<Action['type'], true> 寫，多一個或少一個都會讓 tsc 失敗，不會悄悄和型別脫節。
const ALL_ACTION_TYPES: Record<Action['type'], true> = {
  'dismiss-recent': true,
  'remove-project': true,
  'add-project': true,
  'note-started': true,
  'import-text': true,
  'set-import-events': true,
  'book-import': true,
  'book-import-undo': true,
  'book-import-viewed': true,
  'book-import-settle': true,
  'set-export-events': true,
  'remember-place': true,
  toggle: true,
  'set-progress': true,
  'set-scene-summary': true,
  'commit-text': true,
  'note-large': true,
  'format-apply': true,
  'format-undo': true,
  'format-clear': true,
  'add-duration': true,
  'set-goal': true,
  'set-tour-goal': true,
  'set-hour': true,
  'set-book-goal': true,
  'add-scene': true,
  'set-nodes': true,
  'focus-project': true,
  'attach-file': true,
  toast: true,
  'record-auto-save': true,
  'record-manual-save': true,
  'record-export': true,
  'record-project-save': true,
  'clear-dirty-after-file-save': true,
  'set-filename': true,
  'rename-book': true,
  'defer-title-save': true,
  'note-title-in-file': true,
  'mark-book-meta-persisted': true,
  'set-book-identity': true,
  'promote-stored': true,
  'set-cards': true,
  'update-card': true,
  'set-card-categories': true,
  'delete-card': true,
  'restore-deleted-card': true,
  'add-timeline-event': true,
  'reorder-timeline': true,
  'move-timeline-event': true,
  'trash-add': true,
  'trash-remove': true,
  'trash-restore-deleted': true,
  'trash-update-reason': true,
  'trash-put-back': true,
  'chapter-version-save-manual': true,
  'chapter-version-restore-evicted': true,
  'chapter-version-save-auto-before-restore': true,
  'chapter-version-update-note': true,
  'chapter-version-discard': true,
  'chapter-version-restore-discarded': true,
  'chapter-version-set-restore-undo': true,
  'chapter-version-clear-restore-undo': true,
};

describe('WO-158 分類表：每個動作都要分類', () => {
  it('型別檢查用的對照物都有被用到（避免被 noUnusedLocals 或誤刪）', () => {
    expect(completeTable).toBe(ACTION_MARK);
    expect(incompleteTable).toBe(missingOne);
    expect(projectMarkedHaveProjectId).toBe(true);
  });

  it('分類表的鍵剛好等於全部動作型別', () => {
    expect(Object.keys(ACTION_MARK).sort()).toEqual(Object.keys(ALL_ACTION_TYPES).sort());
  });

  it('每個分類值都是合法的四種之一', () => {
    const allowed: ActionMark[] = ['project', 'active-project', 'self', 'none'];
    for (const [type, mark] of Object.entries(ACTION_MARK)) {
      expect(allowed, `動作 ${type} 的分類不合法`).toContain(mark);
    }
  });

  it('既有分類逐一保持：改稿的 24 個帶 projectId 動作加 chapter-version-restore-evicted，再加 WO-170 書內匯入的三個', () => {
    const projectMarked = Object.entries(ACTION_MARK)
      .filter(([, mark]) => mark === 'project')
      .map(([type]) => type)
      .sort();
    expect(projectMarked).toEqual(
      [
        'book-import',
        'book-import-undo',
        'book-import-settle',
        'set-nodes',
        'add-scene',
        'set-progress',
        'set-scene-summary',
        'rename-book',
        'set-book-goal',
        'set-cards',
        'update-card',
        'set-card-categories',
        'delete-card',
        'restore-deleted-card',
        'add-timeline-event',
        'reorder-timeline',
        'move-timeline-event',
        'trash-add',
        'trash-remove',
        'trash-restore-deleted',
        'trash-update-reason',
        'trash-put-back',
        'chapter-version-save-manual',
        'chapter-version-save-auto-before-restore',
        'chapter-version-update-note',
        'chapter-version-discard',
        'chapter-version-restore-discarded',
        'chapter-version-restore-evicted',
      ].sort(),
    );
    const active = Object.entries(ACTION_MARK)
      .filter(([, mark]) => mark === 'active-project')
      .map(([type]) => type)
      .sort();
    expect(active).toEqual(['add-duration', 'note-large', 'set-goal']);
    const self = Object.entries(ACTION_MARK)
      .filter(([, mark]) => mark === 'self')
      .map(([type]) => type)
      .sort();
    expect(self).toEqual(['commit-text', 'format-apply', 'format-undo']);
  });
});

// ── 3. 復原被清掉的版本 ──────────────────────────────────────────────────────

const PROJECT_ID = 'p-1800000000158';

function versionOf(n: number): ManuscriptVersion {
  return createManuscriptVersion({
    version_id: `v-${String(n).padStart(5, '0')}`,
    chapter_id: `c-${n}`,
    chapter_title_snapshot: `【範例】第 ${n} 章`,
    content: `【範例】第 ${n} 版`,
    note: '',
    source: 'manual',
    saved_at_ms: 1_764_000_000_000 + n * 1000,
    sort_order: 0,
  });
}

function stateWithVersions(count: number): SampleState {
  const base = reduce(createState(NOW), addProjectAction(PROJECT_ID, '【範例】版本稿', 'novel', NOW.getTime(), null));
  const versions = Array.from({ length: count }, (_, i) => versionOf(i + 1));
  return {
    ...base,
    projects: base.projects.map((project) =>
      project.id === PROJECT_ID ? { ...project, manuscriptVersions: versions } : project,
    ),
  };
}

function dirtyOf(state: SampleState, projectId: string): boolean {
  return Boolean(state.saveMeta[projectId]?.dirtySinceFileSave);
}

function revOf(state: SampleState, projectId: string): number {
  return state.contentRevById?.[projectId] ?? 0;
}

describe('WO-158 復原被清掉的版本會標成未存', () => {
  it('復原後該本稿標未存、修訂號加 1；存檔完成後標示消失', () => {
    const before = stateWithVersions(1);
    expect(dirtyOf(before, PROJECT_ID)).toBe(false);
    const evicted = [versionOf(2)];

    const restored = reduce(before, {
      type: 'chapter-version-restore-evicted',
      projectId: PROJECT_ID,
      versions: evicted,
    });
    expect(getProjectChapterVersions(restored, PROJECT_ID)).toHaveLength(2);
    expect(dirtyOf(restored, PROJECT_ID)).toBe(true);
    expect(revOf(restored, PROJECT_ID)).toBe(revOf(before, PROJECT_ID) + 1);

    const saved = reduce(restored, {
      type: 'clear-dirty-after-file-save',
      projectId: PROJECT_ID,
      clearDirty: true,
    });
    expect(dirtyOf(saved, PROJECT_ID)).toBe(false);
    expect(revOf(saved, PROJECT_ID)).toBe(revOf(restored, PROJECT_ID));
  });

  it('沒有復原任何版本（都已存在）時狀態不變，不標未存', () => {
    const before = stateWithVersions(2);
    const after = reduce(before, {
      type: 'chapter-version-restore-evicted',
      projectId: PROJECT_ID,
      versions: [versionOf(1)],
    });
    expect(after).toBe(before);
    expect(dirtyOf(after, PROJECT_ID)).toBe(false);
    expect(revOf(after, PROJECT_ID)).toBe(revOf(before, PROJECT_ID));
  });

  it('只標被復原的那一本，別本稿不受影響', () => {
    const first = stateWithVersions(1);
    const withOther = reduce(first, addProjectAction('p-1800000000159', '【範例】另一本', 'novel', NOW.getTime(), null));
    const after = reduce(withOther, {
      type: 'chapter-version-restore-evicted',
      projectId: PROJECT_ID,
      versions: [versionOf(2)],
    });
    expect(dirtyOf(after, PROJECT_ID)).toBe(true);
    expect(dirtyOf(after, 'p-1800000000159')).toBe(false);
    expect(revOf(after, 'p-1800000000159')).toBe(0);
  });
});

// ── 3b. 自帶標記與開著的稿子（既有行為保持）────────────────────────────────

describe('WO-158 既有的標記方式保持不變', () => {
  it('commit-text 自己標記一次：修訂號只加 1，不會被 reduce 再標一次', () => {
    const state = demoFixtureState(NOW);
    const before = revOf(state, 'fog');
    const after = reduce(state, {
      type: 'commit-text',
      projectId: 'fog',
      nodeId: 'ch-1',
      text: '【範例】WO-158 測試用的新文字',
    });
    expect(dirtyOf(after, 'fog')).toBe(true);
    expect(revOf(after, 'fog')).toBe(before + 1);
  });

  it('commit-text 文字沒變時狀態不變，不標未存', () => {
    const state = demoFixtureState(NOW);
    const project = state.projects.find((item) => item.id === 'fog')!;
    const node = project.nodes[0]!.children![0]!;
    const after = reduce(state, {
      type: 'commit-text',
      projectId: 'fog',
      nodeId: node.id,
      text: node.content ?? '',
    });
    expect(after).toBe(state);
    expect(dirtyOf(after, 'fog')).toBe(false);
  });

  it('set-goal 標記目前開著的稿子，不標別本', () => {
    const opened = reduce(demoFixtureState(NOW), { type: 'focus-project', id: 'fog' });
    expect(opened.activeProjectId).toBe('fog');
    const after = reduce(opened, { type: 'set-goal', goal: 1234 });
    expect(dirtyOf(after, 'fog')).toBe(true);
    expect(revOf(after, 'fog')).toBe(revOf(opened, 'fog') + 1);
    for (const project of after.projects) {
      if (project.id === 'fog') continue;
      expect(dirtyOf(after, project.id)).toBe(false);
    }
  });

  it('動作帶 projectId 且分類為改稿：set-progress 標該本稿', () => {
    const state = demoFixtureState(NOW);
    const after = reduce(state, { type: 'set-progress', projectId: 'fog', nodeId: 'ch-3', progress: 'Final' });
    expect(dirtyOf(after, 'fog')).toBe(true);
    expect(revOf(after, 'fog')).toBe(revOf(state, 'fog') + 1);
  });
});

// ── 4. 不改稿的動作不會冒出「還沒存」──────────────────────────────────────────

describe('WO-158 不改稿的動作不會標成未存', () => {
  function expectNotDirty(state: SampleState, action: Action): void {
    const after = reduce(state, action);
    for (const project of after.projects) {
      expect(dirtyOf(after, project.id), `${action.type} 不該讓 ${project.id} 變成未存`).toBe(false);
      expect(revOf(after, project.id), `${action.type} 不該改 ${project.id} 的修訂號`).toBe(
        revOf(state, project.id),
      );
    }
  }

  it('打開清單裡的稿子（focus-project）', () => {
    const state = demoFixtureState(NOW);
    const target = state.projects.find((item) => item.id !== state.activeProjectId)!;
    expectNotDirty(state, { type: 'focus-project', id: target.id });
  });

  it('切章（remember-place）', () => {
    expectNotDirty(demoFixtureState(NOW), {
      type: 'remember-place',
      projectId: 'fog',
      nodeId: 'ch-2',
      cursor: 5,
    });
  });

  it('展開／收合目錄（toggle）', () => {
    const state = demoFixtureState(NOW);
    const after = reduce(state, { type: 'toggle', projectId: 'fog', nodeId: 'ch-2' });
    expect(after).not.toBe(state); // 確認這個動作真的生效過，不是因為沒動作才沒標
    expectNotDirty(state, { type: 'toggle', projectId: 'fog', nodeId: 'ch-2' });
  });

  it('提示訊息（toast）', () => {
    expectNotDirty(demoFixtureState(NOW), { type: 'toast', message: '【範例】提示' });
  });

  it('清掉排版復原快照（format-clear）', () => {
    expectNotDirty(demoFixtureState(NOW), { type: 'format-clear' });
  });

  it('記錄存檔時間（record-auto-save、record-manual-save）', () => {
    const state = demoFixtureState(NOW);
    expectNotDirty(state, { type: 'record-auto-save', projectId: 'fog', atMs: NOW.getTime() });
    expectNotDirty(state, { type: 'record-manual-save', projectId: 'fog', atMs: NOW.getTime() });
  });

  it('設定一天結束時刻、導覽每日目標（set-hour、set-tour-goal）', () => {
    const state = demoFixtureState(NOW);
    expectNotDirty(state, { type: 'set-hour', hour: 3 });
    expectNotDirty(state, { type: 'set-tour-goal', goal: 777 });
  });

  it('存檔完成清標示（clear-dirty-after-file-save）不會反過來標未存', () => {
    expectNotDirty(demoFixtureState(NOW), {
      type: 'clear-dirty-after-file-save',
      projectId: 'fog',
      clearDirty: true,
    });
  });
});
