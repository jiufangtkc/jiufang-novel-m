/**
 * WO-162：多選的畫面標記與用字（靜態輸出）。真實點擊的流程在 treeMulti.wo162.browser.test.ts。
 */
import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import * as copy from '../copy/treeMultiCopy';
import type { ChapterNode } from '../data/demo';
import { childIdsOf } from '../domain/chapterMulti';
import { LayoutProvider, type LayoutMode } from '../layout';
import { ChapterTree } from './ChapterTree';
import { TreeMultiDeleteConfirm, TreeMultiDock, TreeMultiMoveList } from './TreeMultiDock';
import type { ScreenMultiLevel } from './useTreeMulti';

const noop = () => undefined;

const NODES: ChapterNode[] = [
  {
    id: 'v1',
    type: 'folder',
    title: '卷甲',
    children: [
      {
        id: 'c1',
        type: 'file',
        title: '章一',
        progress: 'Draft',
        content: '一二三',
        children: [
          { id: 's1', type: 'scene', title: '幕一', content: '' },
          { id: 's2', type: 'scene', title: '幕二', content: '' },
        ],
      },
      { id: 'c2', type: 'file', title: '章二', content: '' },
    ],
  },
  { id: 'f1', type: 'file', title: '番外', content: '' },
];

function html(element: ReactElement, mode: LayoutMode = 'phone-portrait'): string {
  return renderToStaticMarkup(
    createElement(LayoutProvider, { initialMode: mode }, createElement(MemoryRouter, null, element)),
  );
}

function tree(level: ScreenMultiLevel | null, checked: string[] = [], mode: LayoutMode = 'phone-portrait'): string {
  const set = new Set(checked);
  return html(
    createElement(ChapterTree, {
      projectId: 'p',
      nodes: NODES,
      depth: 0,
      organizing: true,
      desktop: false,
      draggingId: null,
      drop: null,
      editingId: null,
      onToggle: noop,
      onMore: noop,
      onPick: noop,
      onProgress: noop,
      onDragStart: noop,
      onRename: noop,
      onCancelRename: noop,
      onDismissInline: noop,
      onInlineRename: noop,
      multi: level
        ? {
            level,
            checked: set,
            onToggle: noop,
            onToggleGroup: noop,
            groupState: (parentId: string) => {
              const ids = childIdsOf(NODES, parentId, level);
              return { checked: ids.filter((id) => set.has(id)).length, total: ids.length };
            },
          }
        : undefined,
    }),
    mode,
  );
}

/** 某一列從 data-node-id 起到下一列之前的標記；列的 class 在 data-node-id 前面。 */
function row(markup: string, id: string): { open: string; body: string } {
  const at = markup.indexOf(`data-node-id="${id}"`);
  expect(at, `找得到列 ${id}`).toBeGreaterThan(-1);
  const start = markup.lastIndexOf('<div class="tree-row', at);
  const next = markup.indexOf('<div class="tree-row', at);
  return { open: markup.slice(start, at), body: markup.slice(at, next < 0 ? undefined : next) };
}

describe('WO-162 目錄列', () => {
  it('沒進多選：沒有方框，把手照舊', () => {
    const markup = tree(null);
    expect(markup).not.toContain('tree-check');
    expect(markup).not.toContain('is-multi');
    expect(markup.split('的拖曳把手').length - 1).toBe(6);
  });

  it('章層：章可勾、卷是捷徑顯示已選 n／m、幕淡色不可勾、沒有把手', () => {
    const markup = tree('chapter', ['c1']);
    expect(markup).not.toContain('拖曳把手');
    expect(markup).toContain('aria-label="勾選「卷甲」裡的全部章"');
    expect(row(markup, 'v1').body).toContain('已選 1／2');
    expect(row(markup, 'v1').body).toContain('aria-checked="mixed"');
    expect(row(markup, 'c1').body).toContain('aria-checked="true"');
    expect(row(markup, 'c2').body).toContain('aria-checked="false"');
    expect(row(markup, 'f1').body).toContain('aria-label="勾選「番外」"');
    expect(row(markup, 's1').open).toContain('is-dim');
    expect(row(markup, 's1').body).not.toContain('role="checkbox"');
  });

  it('幕層：幕可勾、章是捷徑、沒有幕的章寫「沒有幕」、卷淡色', () => {
    const markup = tree('scene', ['s1', 's2']);
    expect(markup).toContain('aria-label="勾選「章一」裡的全部幕"');
    expect(row(markup, 'c1').body).toContain('已選 2／2');
    expect(row(markup, 'c1').body).toContain('aria-checked="true"');
    expect(row(markup, 'c2').open).toContain('is-dim');
    expect(row(markup, 'c2').body).toContain('沒有幕');
    expect(row(markup, 'c2').body).not.toContain('role="checkbox"');
    expect(row(markup, 'v1').open).toContain('is-dim');
    expect(row(markup, 'v1').body).not.toContain('role="checkbox"');
    expect(row(markup, 's1').body).toContain('aria-checked="true"');
  });
});

describe('WO-162 整理列', () => {
  const dock = (count: number, level: ScreenMultiLevel = 'chapter', hasScenes = true) =>
    html(
      createElement(TreeMultiDock, {
        level,
        count,
        hasScenes,
        onLevel: noop,
        onMove: noop,
        onDelete: noop,
        onEnd: noop,
      }),
    );
  const button = (markup: string, testId: string) =>
    new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`).exec(markup)![0];

  it('只有「章｜幕」兩顆，預設章；沒勾時移到與刪除不能按', () => {
    const markup = dock(0);
    expect(markup.split('role="tab"').length - 1).toBe(2);
    expect(button(markup, 'multi-level-章')).toContain('aria-selected="true"');
    expect(button(markup, 'multi-level-幕')).toContain('aria-selected="false"');
    expect(markup).toContain('點一下來勾選');
    expect(button(markup, 'multi-move')).toContain('disabled');
    expect(button(markup, 'multi-delete')).toContain('disabled');
    expect(markup.indexOf('移到…')).toBeLessThan(markup.indexOf('>刪除<'));
    expect(markup.indexOf('>刪除<')).toBeLessThan(markup.indexOf('結束多選'));
  });

  it('超過 10 個：改橘字提示，只有刪除不能按', () => {
    const markup = dock(12);
    expect(markup).toContain('已選 12 章，一次最多刪 10 章，請分次刪');
    expect(markup).toContain('class="hint rename-warn"');
    expect(button(markup, 'multi-delete')).toContain('disabled');
    expect(button(markup, 'multi-move')).not.toContain('disabled');
    expect(button(dock(10), 'multi-delete')).not.toContain('disabled');
    expect(dock(11, 'scene')).toContain('已選 11 幕，一次最多刪 10 幕，請分次刪');
  });

  it('這本沒有幕：「幕」灰掉並寫原因', () => {
    const markup = dock(0, 'chapter', false);
    expect(button(markup, 'multi-level-幕')).toContain('disabled');
    expect(markup).toContain('這本還沒有幕');
  });
});

describe('WO-162 移到哪裡與刪除確認', () => {
  const list = (level: ScreenMultiLevel, checked: string[]) =>
    html(createElement(TreeMultiMoveList, { nodes: NODES, level, checked: new Set(checked), onPick: noop }));

  it('章的清單：最上層一區在前，再一卷一區；被勾的列不能按並寫已勾', () => {
    const markup = list('chapter', ['c2']);
    const order = [
      '最上層（不放在任何卷）',
      '放到最上層最前面',
      '放到「番外」後面',
      '>不放在任何卷<',
      '最上層最後面',
      '卷甲',
      '放到這卷最前面',
      '放到這卷最後面',
      '放到「章一」後面',
      '放到「章二」後面',
    ].map((text) => markup.indexOf(text));
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*><span>放到「章二」後面<\/span><small>已勾<\/small>/);
  });

  it('幕的清單：一章一區；沒有幕的章只有「放到這章裡」', () => {
    const markup = list('scene', ['s1']);
    const sections = markup.split('data-move-section="').slice(1);
    expect(sections.map((text) => text.slice(0, text.indexOf('"')))).toEqual(['c1', 'c2', 'f1']);
    expect(sections[0]).toContain('放到這章最前面');
    expect(sections[0]).toContain('放到這章最後面');
    expect(sections[0]).toContain('放到「幕二」後面');
    expect(sections[1]).toContain('放到這章裡');
    expect(sections[1]!.split('<button').length - 1).toBe(1);
    expect(markup).not.toContain('暫定');
  });

  it('名稱空白的卷、章、幕用既有的未命名寫法', () => {
    const blank: ChapterNode[] = [
      {
        id: 'v1',
        type: 'folder',
        title: '',
        children: [
          {
            id: 'c1',
            type: 'file',
            title: '  ',
            content: '',
            children: [{ id: 's1', type: 'scene', title: '', content: '' }],
          },
        ],
      },
    ];
    const render = (level: ScreenMultiLevel) =>
      html(createElement(TreeMultiMoveList, { nodes: blank, level, checked: new Set<string>(), onPick: noop }));
    expect(render('chapter')).toContain('放到「未命名章節」後面');
    expect(render('chapter')).toContain('（未命名）</p>');
    expect(render('scene')).toContain('>未命名章節</p>');
    expect(render('scene')).toContain('放到「（未命名）」後面');
    expect(render('chapter') + render('scene')).not.toContain('「」');
  });

  it('刪除確認的幕數加千分位', () => {
    const scenes: ChapterNode[] = Array.from({ length: 1000 }, (_, index) => ({
      id: `s${index}`,
      type: 'scene' as const,
      title: `幕${index}`,
      content: '',
    }));
    const nodes: ChapterNode[] = [{ id: 'c1', type: 'file', title: '章一', content: '', children: scenes }];
    const level: ScreenMultiLevel = 'chapter';
    const markup = html(
      createElement(TreeMultiDeleteConfirm, {
        nodes,
        level,
        ids: ['c1'],
        archivePersistOk: true,
        desktop: false,
        onDelete: noop,
        onKeep: noop,
      }),
    );
    expect(markup).toContain('裡面有 1,000 幕、共 0 字，會一起刪除。');
  });

  it('刪除確認：標題、合計、三行小字、兩顆鈕', () => {
    const confirm = (level: ScreenMultiLevel, ids: string[], archivePersistOk = true) =>
      html(
        createElement(TreeMultiDeleteConfirm, {
          nodes: NODES,
          level,
          ids,
          archivePersistOk,
          desktop: false,
          onDelete: noop,
          onKeep: noop,
        }),
      );
    const markup = confirm('chapter', ['c1', 'c2']);
    expect(markup).toContain('刪除這 2 章？');
    expect(markup).toContain('裡面有 2 幕、共 3 字，會一起刪除。');
    expect(markup).toContain('刪除後 10 秒內可以按「復原」。');
    expect(markup).toContain('最近刪除的 10 項會留在這支手機');
    expect(markup).toContain('最近刪除只留 10 項，更早的會被擠掉。');
    expect(markup).toContain('>留著<');
    const empty = confirm('scene', ['s1'], false);
    expect(empty).toContain('刪除這 1 幕？');
    expect(empty).toContain('共 0 字，會一起刪除。');
    expect(empty).not.toContain('最近刪除的 10 項會留在');
  });
});

describe('WO-162 用字', () => {
  const texts = [
    ...Object.values(copy).flatMap((value) =>
      typeof value === 'string' ? [value] : typeof value === 'object' ? Object.values(value) : [],
    ),
    copy.multiMoveAfter('〇〇'),
    copy.multiSelected(1200, 'chapter'),
    copy.multiOverLimit(11, 'scene'),
    copy.multiGroupCount(1, 2),
    copy.multiDeleteQuestion(2, 'scene'),
    copy.multiDeletedToast(3, 'chapter'),
    copy.multiMovedToast(3, 'scene'),
    copy.multiCheckAria('〇〇'),
    copy.multiCheckGroupAria('〇〇', 'chapter'),
  ];

  it('沒有簡體字、中國用語，也沒有不該出現的識別字樣', () => {
    const simplified = '这个们还开关说么为见后从两乐书页应当发会来对样储时间转导选项设显击钮档传该尝状态栏载录运种单务总带给组决范围类别资删动复选';
    const china = ['软件', '默认', '默認', '信息', '文件夹', '文件夾', '視頻', '緩存', '勾选'];
    expect(texts.length).toBeGreaterThan(25);
    for (const text of texts) {
      for (const char of simplified) expect(text.includes(char), `「${text}」含簡體字「${char}」`).toBe(false);
      for (const word of china) expect(text.includes(word), `「${text}」含中國用語「${word}」`).toBe(false);
      expect(text).not.toMatch(/KEY|TOKEN|SECRET|PASSWORD|API/i);
    }
    expect(copy.multiSelected(1200, 'chapter')).toBe('已選 1,200 章');
  });

  it('更新說明 0.21.0 是定稿那一句', () => {
    expect(readFileSync(new URL('../data/whatsNew.ts', import.meta.url), 'utf8')).toContain(
      "{ version: '0.21.0', items: ['整理目錄時可以一次勾好幾章或幾幕，一起移動或刪除'] }",
    );
  });
});
