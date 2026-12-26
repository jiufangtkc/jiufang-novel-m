/**
 * D-06：WO-176 補強測試（node 環境）。
 * 用自訂的多卷多章稿子驗證：
 * 1. 搜尋結果分組標題：幕顯示「章名 › 幕名」、章直接有正文只顯示章名，不同章同名的幕也分得清楚。
 * 2. 點進某一幕後再回目錄：所在的卷與章展開、其他卷章維持收合、記住的位置就是那一幕。
 */
import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import { findNode } from '../data/demo';
import { locateNode } from '../domain/chapterOps';
import { loadTreePlace } from '../screens/treeScroll';
import {
  groupHits,
  groupTitle,
  indexOfRef,
  planReplaceAll,
  rememberJumpTarget,
  searchBody,
} from './BookSearchPanelModel';

const Q = '燈塔';

const sc = (id: string, title: string, content: string): ChapterNode => ({ id, type: 'scene', title, progress: 'Draft', content });

function book(): ChapterNode[] {
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '第一卷',
      expanded: false,
      children: [
        { id: 'c1', type: 'file', title: '第一章　來信', content: '信裡提到燈塔。', expanded: false, children: [] },
        {
          id: 'c2',
          type: 'file',
          title: '第二章　出海',
          content: '',
          expanded: false,
          children: [sc('s2a', '幕 1　上坡', '遠遠看見燈塔。'), sc('s2b', '幕 2　下坡', '沒有關鍵字')],
        },
      ],
    },
    {
      id: 'v2',
      type: 'folder',
      title: '第二卷',
      expanded: false,
      children: [
        {
          id: 'c3',
          type: 'file',
          title: '第三章　歸來',
          content: '章本身也提到燈塔。',
          expanded: false,
          children: [sc('s3a', '幕 1　上坡', '回頭又望見燈塔。')],
        },
      ],
    },
    // 沒有卷、直接放在最上層的章
    { id: 'c4', type: 'file', title: '番外', content: '燈塔的番外', expanded: false, children: [sc('s4a', '幕 1　上坡', '燈塔下')] },
  ];
}

function memoryStore() {
  const saved = new Map<string, string>();
  return {
    setItem: (k: string, v: string) => void saved.set(k, v),
    getItem: (k: string) => saved.get(k) ?? null,
  };
}

/** 目錄上看得到的列（祖先全部展開才算看得到），與目錄畫面規則相同。 */
function visibleIds(nodes: readonly ChapterNode[]): string[] {
  const out: string[] = [];
  const walk = (list: readonly ChapterNode[]) => {
    for (const node of list) {
      out.push(node.id);
      if (node.children?.length && node.expanded !== false) walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

describe('D-06 WO-176 搜尋結果顯示章名', () => {
  it('幕顯示「章名 › 幕名」，章直接有正文只顯示章名，最上層章底下的幕也一樣', () => {
    const nodes = book();
    const groups = groupHits(searchBody(nodes, Q, 'book', null), nodes);
    expect(groups.map((g) => [g.nodeId, g.title])).toEqual([
      ['c1', '第一章　來信'],
      ['s2a', '第二章　出海 › 幕 1　上坡'],
      ['c3', '第三章　歸來'],
      ['s3a', '第三章　歸來 › 幕 1　上坡'],
      ['c4', '番外'],
      ['s4a', '番外 › 幕 1　上坡'],
    ]);
    // 章直接有正文的標題不含多餘的「›」
    for (const id of ['c1', 'c3', 'c4']) {
      expect(groups.find((g) => g.nodeId === id)!.title).not.toContain('›');
    }
  });

  it('不同章裡同名的幕，標題因章名而分得開', () => {
    const nodes = book();
    const titles = ['s2a', 's3a', 's4a'].map((id) => groupTitle(nodes, id));
    expect(new Set(titles).size).toBe(3);
  });

  it('沒有給節點樹或找不到節點時，退回節點自己的名字，不丟錯', () => {
    const nodes = book();
    const hits = searchBody(nodes, Q, 'book', null);
    expect(groupHits(hits).map((g) => g.title)).toContain('幕 1　上坡');
    expect(groupTitle(nodes, 'nope', '備用名')).toBe('備用名');
    expect(groupTitle(nodes, 'nope')).toBe('');
  });

  it('「這一章」搜尋只列該章，標題一樣帶章名', () => {
    const nodes = book();
    const groups = groupHits(searchBody(nodes, Q, 'chapter', 's3a'), nodes);
    expect(groups.map((g) => g.title)).toEqual(['第三章　歸來 › 幕 1　上坡']);
  });

  it('全部取代後留下的紀錄標題，與搜尋結果的分組標題一致', () => {
    const nodes = book();
    const plan = planReplaceAll(nodes, Q, '燈台', 'book', null, 1)!;
    const titles = new Map(plan.record.entries.map((e) => [e.nodeId, e.title]));
    expect(titles.get('s2a')).toBe('第二章　出海 › 幕 1　上坡');
    expect(titles.get('c1')).toBe('第一章　來信');
    expect(titles.get('s4a')).toBe('番外 › 幕 1　上坡');
  });
});

describe('D-06 WO-176 點進某一幕後回到目錄', () => {
  it('全部收合時：點進第二卷的幕，只有它所在的卷與章展開，並記住位置就是那一幕', () => {
    const nodes = book();
    const store = memoryStore();
    expect(visibleIds(nodes)).toEqual(['v1', 'v2', 'c4']);

    const hits = searchBody(nodes, Q, 'book', null);
    const target = hits[indexOfRef(hits, { nodeId: 's3a', ordinal: 0 })]!;
    expect(target.nodeId).toBe('s3a');

    const expanded = rememberJumpTarget(store, 'p1', nodes, target.nodeId)!;
    expect(expanded).not.toBeNull();
    expect(findNode(expanded, 'v2')!.expanded).toBe(true);
    expect(findNode(expanded, 'c3')!.expanded).toBe(true);
    // 其他卷、章維持收合，不會整本展開
    expect(findNode(expanded, 'v1')!.expanded).toBe(false);
    expect(findNode(expanded, 'c4')!.expanded).toBe(false);
    expect(visibleIds(expanded)).toEqual(['v1', 'v2', 'c3', 's3a', 'c4']);

    // 回到目錄時，選中框標在被記住的那一幕，且該列看得到
    const place = loadTreePlace(store, 'p1')!;
    expect(place.nodeId).toBe('s3a');
    expect(visibleIds(expanded)).toContain(place.nodeId);
    expect(place.offset).toBe(0);
  });

  it('記住的位置帶有同層前一個節點，節點之後被刪掉時可回到附近', () => {
    const nodes = book();
    const store = memoryStore();
    rememberJumpTarget(store, 'p1', nodes, 's2b');
    expect(loadTreePlace(store, 'p1')).toEqual({ nodeId: 's2b', prevId: 's2a', offset: 0 });
    rememberJumpTarget(store, 'p1', nodes, 's2a');
    expect(loadTreePlace(store, 'p1')).toEqual({ nodeId: 's2a', prevId: null, offset: 0 });
  });

  it('點進直接有正文的章：只展開它的卷，並標在該章', () => {
    const nodes = book();
    const store = memoryStore();
    const expanded = rememberJumpTarget(store, 'p1', nodes, 'c1')!;
    expect(visibleIds(expanded)).toEqual(['v1', 'c1', 'c2', 'v2', 'c4']);
    expect(loadTreePlace(store, 'p1')!.nodeId).toBe('c1');
  });

  it('最上層沒有卷的章底下的幕：展開那一章即可', () => {
    const nodes = book();
    const expanded = rememberJumpTarget(memoryStore(), 'p1', nodes, 's4a')!;
    expect(findNode(expanded, 'c4')!.expanded).toBe(true);
    expect(locateNode(expanded, 's4a')!.parentId).toBe('c4');
    expect(findNode(expanded, 'v1')!.expanded).toBe(false);
  });

  it('祖先本來就展開時不必寫回節點樹，但位置仍會記住；找不到的節點什麼都不記', () => {
    const open = book().map((n) => ({
      ...n,
      expanded: true,
      children: n.children?.map((c) => ({ ...c, expanded: true })),
    }));
    const store = memoryStore();
    expect(rememberJumpTarget(store, 'p1', open, 's3a')).toBeNull();
    expect(loadTreePlace(store, 'p1')!.nodeId).toBe('s3a');

    const other = memoryStore();
    expect(rememberJumpTarget(other, 'p1', open, 'nope')).toBeNull();
    expect(loadTreePlace(other, 'p1')).toBeNull();
  });

  it('不同稿子的記住位置互不干擾，也不會改動傳入的原節點樹', () => {
    const nodes = book();
    const before = JSON.stringify(nodes);
    const store = memoryStore();
    rememberJumpTarget(store, 'p1', nodes, 's2a');
    rememberJumpTarget(store, 'p2', nodes, 's3a');
    expect(loadTreePlace(store, 'p1')!.nodeId).toBe('s2a');
    expect(loadTreePlace(store, 'p2')!.nodeId).toBe('s3a');
    expect(JSON.stringify(nodes)).toBe(before);
  });
});
