import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { readBookBytes } from '../db/library';
import { CURRENT_SCHEMA_VERSION, currentSchemaVersion } from '../db/migrations';
import { writeFileProject, type FileProjectInfo } from '../db/projectFile';
import { openMemoryDb } from '../db/wasmDb';
import { findNode, updateNodeShared } from '../data/demo';
import { withoutNode } from '../domain/chapterOps';
import { deletedFromNode } from '../domain/chapterVersions';
import { loadProjects, saveProjects, type KeyValueStore } from '../domain/outline';
import { nodesAfterDeleteUndo } from '../domain/undoDelete';
import { attachActionForBook, manuscriptBytesOn, reduce } from './sampleStore';
import { demoFixtureState } from './testing/sampleFixture';

const findOutlineNode = findNode;

const info: FileProjectInfo = {
  title: '【範例】大綱',
  logline: '',
  currentTheme: '',
  globalFontFamily: '',
  globalFontSize: 12,
  editorFontFamily: '',
  editorFontSize: 16,
  targetWordCount: 1000,
  dailyTargetWordCount: 300,
  categoryOrder: null,
  expandedCategories: null,
  categoriesMeta: '{}',
  lastOpenedNodeId: null,
  lastCursorPosition: 0,
};

function sampleTree(): ChapterNode[] {
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '【範例】第一卷',
      expanded: true,
      children: [
        {
          id: 'c1',
          type: 'file',
          title: '【範例】第一章',
          progress: 'Draft',
          content: '【範例】第一章正文。',
          expanded: true,
          children: [{ id: 's1', type: 'scene', title: '【範例】幕一', content: '【範例】幕一正文。' }],
        },
        { id: 'c2', type: 'file', title: '【範例】第二章', progress: '1st Edit', content: '【範例】第二章正文。', expanded: true },
      ],
    },
  ];
}

async function fixtureBytes(c1Summary = ''): Promise<Uint8Array> {
  const db = await openMemoryDb(new Uint8Array());
  try {
    writeFileProject(db.sql, info, sampleTree(), [], []);
    db.sql.exec('ALTER TABLE chapters ADD COLUMN custom_x TEXT');
    db.sql.run('UPDATE chapters SET custom_x = ? WHERE id = ?', ['未知欄位要保留', 'c2']);
    db.sql.run('UPDATE chapters SET scene_summary = ? WHERE id = ?', ['別章原有的摘要', 'c2']);
    if (c1Summary) db.sql.run('UPDATE chapters SET scene_summary = ? WHERE id = ?', [c1Summary, 'c1']);
    return db.exportBytes();
  } finally {
    db.close();
  }
}

async function openFixtureState(key: string, c1Summary = '') {
  const bytes = await fixtureBytes(c1Summary);
  const book = await readBookBytes('【範例】大綱.db', bytes, key);
  const state = reduce(demoFixtureState(new Date('2026-12-02T03:00:00Z')), attachActionForBook(book, { updatedLabel: '剛剛' }));
  return { bytes, state };
}

describe('WO-148 setSceneSummary：記憶體狀態', () => {
  it('只更新被改的節點，其他節點維持同一個物件', () => {
    const state = demoFixtureState(new Date('2026-12-02T03:00:00Z'));
    const before = state.projects.find((p) => p.id === 'fog')!;
    const next = reduce(state, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '  第一章要做的事\n' });
    const after = next.projects.find((p) => p.id === 'fog')!;
    expect(findOutlineNode(after.nodes, 'ch-1')?.sceneSummary).toBe('第一章要做的事');
    expect(findOutlineNode(after.nodes, 'ch-2')).toBe(findOutlineNode(before.nodes, 'ch-2'));
    expect(next.projects.find((p) => p.id !== 'fog')).toBe(state.projects.find((p) => p.id !== 'fog'));
  });

  it('剛好 60 字可保存，61 字被拒（狀態不變）', () => {
    const state = demoFixtureState(new Date('2026-12-02T03:00:00Z'));
    const ok = reduce(state, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '字'.repeat(60) });
    expect(findOutlineNode(ok.projects.find((p) => p.id === 'fog')!.nodes, 'ch-1')?.sceneSummary).toBe('字'.repeat(60));
    const rejected = reduce(ok, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '字'.repeat(61) });
    expect(rejected).toBe(ok);
  });

  it('沒有變化、找不到節點時不動狀態；清空可存成空字串', () => {
    const state = demoFixtureState(new Date('2026-12-02T03:00:00Z'));
    expect(reduce(state, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '   ' })).toBe(state);
    expect(reduce(state, { type: 'set-scene-summary', projectId: 'fog', nodeId: '不存在', text: '字' })).toBe(state);
    expect(reduce(state, { type: 'set-scene-summary', projectId: '不存在', nodeId: 'ch-1', text: '字' })).toBe(state);
    const written = reduce(state, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '寫了' });
    const cleared = reduce(written, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '' });
    expect(findOutlineNode(cleared.projects.find((p) => p.id === 'fog')!.nodes, 'ch-1')?.sceneSummary).toBe('');
  });

  it('卷與幕也能寫摘要', () => {
    const { state } = { state: demoFixtureState(new Date('2026-12-02T03:00:00Z')) };
    const project = state.projects.find((p) => p.id === 'fog')!;
    const volume = project.nodes.find((node) => node.type === 'folder')!;
    const next = reduce(state, { type: 'set-scene-summary', projectId: 'fog', nodeId: volume.id, text: '卷的摘要' });
    expect(findOutlineNode(next.projects.find((p) => p.id === 'fog')!.nodes, volume.id)?.sceneSummary).toBe('卷的摘要');
  });
});

describe('WO-148 返工：既有超長摘要（75 字）可以慢慢刪短', () => {
  const seventyFive = '字'.repeat(75);

  it('記憶體：75 字刪成 65 字可存；改成 76 字被拒；60 字以內照常', () => {
    const base = demoFixtureState(new Date('2026-12-02T03:00:00Z'));
    const fog = base.projects.find((p) => p.id === 'fog')!;
    const withLong = reduce(base, {
      type: 'set-nodes',
      projectId: 'fog',
      nodes: updateNodeShared(fog.nodes, 'ch-1', (node) => ({ ...node, sceneSummary: seventyFive })) as ChapterNode[],
    });
    const read = (s: typeof base) => findNode(s.projects.find((p) => p.id === 'fog')!.nodes, 'ch-1')?.sceneSummary;
    expect(read(withLong)).toBe(seventyFive);
    const shorter = reduce(withLong, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '字'.repeat(65) });
    expect(read(shorter)).toBe('字'.repeat(65));
    expect(reduce(withLong, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '字'.repeat(76) })).toBe(withLong);
    // 已存 65 字之後，比 65 長但沒超過原本 75 的規則以「目前已存的」為準：66 字就被拒
    expect(reduce(shorter, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '字'.repeat(66) })).toBe(shorter);
    const small = reduce(withLong, { type: 'set-scene-summary', projectId: 'fog', nodeId: 'ch-1', text: '字'.repeat(40) });
    expect(read(small)).toBe('字'.repeat(40));
  });

  it('檔案稿：75 字刪成 65 字，寫回後讀回仍是 65 字，其他章不變', async () => {
    const { bytes, state } = await openFixtureState('file-wo148-long', seventyFive);
    const project = state.projects.find((p) => p.id === 'file-wo148-long')!;
    expect(findNode(project.nodes, 'c1')?.sceneSummary).toBe(seventyFive);
    const next = reduce(state, { type: 'set-scene-summary', projectId: 'file-wo148-long', nodeId: 'c1', text: '字'.repeat(65) });
    expect(findNode(next.projects.find((p) => p.id === 'file-wo148-long')!.nodes, 'c1')?.sceneSummary).toBe('字'.repeat(65));
    const rejected = reduce(state, { type: 'set-scene-summary', projectId: 'file-wo148-long', nodeId: 'c1', text: '字'.repeat(76) });
    expect(rejected).toBe(state);
    const saved = await manuscriptBytesOn(next, next.projects.find((p) => p.id === 'file-wo148-long')!, bytes);
    const reopened = await readBookBytes('【範例】大綱.db', saved, 'file-wo148-long-reopen');
    expect(findNode(reopened.tree, 'c1')?.sceneSummary).toBe('字'.repeat(65));
    expect(findNode(reopened.tree, 'c2')?.sceneSummary).toBe('別章原有的摘要');
  });
});

describe('WO-148 本機非檔案稿', () => {
  it('摘要隨既有 saveProjects 一併存下並讀回', () => {
    const state = reduce(demoFixtureState(new Date('2026-12-02T03:00:00Z')), {
      type: 'set-scene-summary',
      projectId: 'fog',
      nodeId: 'ch-1',
      text: '本機稿摘要',
    });
    const data: Record<string, string> = {};
    const store: KeyValueStore = {
      getItem: (key) => data[key] ?? null,
      setItem: (key, value) => {
        data[key] = value;
      },
    };
    saveProjects(store, state.projects);
    const loaded = loadProjects(store)!;
    expect(findOutlineNode(loaded.find((p) => p.id === 'fog')!.nodes, 'ch-1')?.sceneSummary).toBe('本機稿摘要');
  });
});

describe('WO-148 檔案稿寫回與讀回（程式組出的 .db）', () => {
  it('scene_summary 寫回後讀得到；schema 仍為 14；其他節點與未知欄位不變', async () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
    const { bytes, state } = await openFixtureState('file-wo148');
    const project = state.projects.find((p) => p.id === 'file-wo148')!;
    const next = reduce(state, { type: 'set-scene-summary', projectId: 'file-wo148', nodeId: 'c1', text: '  第一章的梗概  ' });
    const nextProject = next.projects.find((p) => p.id === 'file-wo148')!;
    expect(findNode(nextProject.nodes, 'c1')?.sceneSummary).toBe('第一章的梗概');
    // 沒被改的節點沿用同一個物件
    expect(findNode(nextProject.nodes, 'c2')).toBe(findNode(project.nodes, 'c2'));

    const saved = await manuscriptBytesOn(next, nextProject, bytes);
    const db = await openMemoryDb(saved);
    try {
      const rows = db.sql.select('SELECT id, scene_summary, custom_x, content, name FROM chapters ORDER BY id');
      const byId = new Map(rows.map((row) => [String(row.id), row]));
      expect(byId.get('c1')?.scene_summary).toBe('第一章的梗概');
      expect(byId.get('c2')?.scene_summary).toBe('別章原有的摘要');
      expect(byId.get('c2')?.custom_x).toBe('未知欄位要保留');
      expect(byId.get('c2')?.content).toBe('【範例】第二章正文。');
      expect(byId.get('s1')?.scene_summary ?? '').toBe('');
      expect(byId.get('c1')?.content).toBe('【範例】第一章正文。');
      expect(currentSchemaVersion(db.sql)).toBe(14);
    } finally {
      db.close();
    }

    // 再讀回：節點上看得到
    const reopened = await readBookBytes('【範例】大綱.db', saved, 'file-wo148-reopen');
    expect(findNode(reopened.tree, 'c1')?.sceneSummary).toBe('第一章的梗概');
    expect(findNode(reopened.tree, 'c2')?.sceneSummary).toBe('別章原有的摘要');
  });

  it('把摘要刪光後寫回是空字串，再讀回回到「沒有自寫摘要」', async () => {
    const { bytes, state } = await openFixtureState('file-wo148-clear');
    let next = reduce(state, { type: 'set-scene-summary', projectId: 'file-wo148-clear', nodeId: 'c2', text: '' });
    next = reduce(next, { type: 'set-scene-summary', projectId: 'file-wo148-clear', nodeId: 'c2', text: '' });
    const project = next.projects.find((p) => p.id === 'file-wo148-clear')!;
    const saved = await manuscriptBytesOn(next, project, bytes);
    const reopened = await readBookBytes('【範例】大綱.db', saved, 'file-wo148-clear-reopen');
    expect((findNode(reopened.tree, 'c2')?.sceneSummary ?? '').trim()).toBe('');
  });
});

describe('WO-148 刪除後從最近刪除放回，摘要跟著回來', () => {
  it('封存快照含 sceneSummary，放回後仍在（含底下幕）', () => {
    const nodes = sampleTree();
    nodes[0]!.children![0]!.sceneSummary = '章的摘要';
    nodes[0]!.children![0]!.children![0]!.sceneSummary = '幕的摘要';
    const record = deletedFromNode(nodes, 'c1', 1_700_000_000_000, 'rec-1');
    expect(record).not.toBeNull();
    const without = withoutNode(nodes, 'c1')!;
    expect(findNode(without, 'c1')).toBeNull();
    const restored = nodesAfterDeleteUndo(without, { snapshot: [], deleted: record! });
    expect(findNode(restored, 'c1')?.sceneSummary).toBe('章的摘要');
    expect(findNode(restored, 's1')?.sceneSummary).toBe('幕的摘要');
  });
});
