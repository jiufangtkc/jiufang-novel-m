import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import {
  buildPlaceGroups,
  findPlaceOption,
  insertImportedChapters,
  isBlankBook,
  mergeHead,
  mergeTail,
  mergedContent,
  planChapterUndo,
  sceneParentsOf,
} from './bookImport';

/** 只用【範例】假稿。 */
const file = (id: string, title: string, children?: ChapterNode[]): ChapterNode => ({
  id,
  type: 'file',
  title,
  progress: 'Draft',
  content: `【範例】${title}`,
  expanded: true,
  ...(children ? { children } : {}),
});
const scene = (id: string, title: string): ChapterNode => ({ id, type: 'scene', title, content: `【範例】${title}` });
const volume = (id: string, title: string, children: ChapterNode[]): ChapterNode => ({
  id,
  type: 'folder',
  title,
  expanded: true,
  children,
});
const imported = (n: number): ChapterNode[] =>
  Array.from({ length: n }, (_, index) => file(`new${index + 1}`, `匯入第${index + 1}章`));

/** 有分卷：第一卷（兩章，第一章有兩幕）、第二卷（兩章）。 */
const withVolumes = (): ChapterNode[] => [
  volume('v1', '第一卷　霧港', [
    file('c1', '第一章　末班車', [scene('s1', '第一幕　月台'), scene('s2', '第二幕　賣花的孩子')]),
    file('c2', '第二章　雨夜的狐狸'),
  ]),
  volume('v2', '第二卷　燈塔', [file('c3', '第三章　燈塔的信'), file('c4', '第四章　潮聲')]),
];

/** 沒有分卷：章直接排在最上層。 */
const flat = (): ChapterNode[] => [
  file('c1', '第一章　末班車', [scene('s1', '第一幕　月台'), scene('s2', '第二幕　賣花的孩子')]),
  file('c2', '第二章　雨夜的狐狸'),
  file('c3', '第三章　燈塔的信'),
];

/** 目錄由上到下（章、卷）的 id，幕不列。 */
const order = (nodes: readonly ChapterNode[]): string[] =>
  nodes.flatMap((node) => [node.id, ...order((node.children ?? []).filter((child) => child.type !== 'scene'))]);

describe('WO-170 選位置清單', () => {
  it('有分卷：全書→最上層→各卷（卷首、每章後、卷尾），預設是放到全書最後面', () => {
    const groups = buildPlaceGroups(withVolumes());
    expect(groups.map((group) => group.heading)).toEqual(['全書', '最上層（不放在任何卷）', '第一卷　霧港', '第二卷　燈塔']);
    expect(groups[0]!.options.map((option) => option.optionLabel)).toEqual(['放到全書最後面']);
    expect(groups[0]!.options[0]!.isDefault).toBe(true);
    expect(groups[1]!.options.map((option) => option.optionLabel)).toEqual(['放到最上層最前面']);
    expect(groups[2]!.options.map((option) => option.optionLabel)).toEqual([
      '放到這卷最前面',
      '放到『第一章　末班車』後面',
      '放到『第二章　雨夜的狐狸』後面',
      '放到這卷最後面',
    ]);
    expect(groups[3]!.options.map((option) => option.optionLabel)).toEqual([
      '放到這卷最前面',
      '放到『第三章　燈塔的信』後面',
      '放到『第四章　潮聲』後面',
      '放到這卷最後面',
    ]);
    // 只有一個預設
    expect(groups.flatMap((group) => group.options).filter((option) => option.isDefault)).toHaveLength(1);
  });

  it('清單只列卷與章，不列幕', () => {
    const labels = buildPlaceGroups(withVolumes()).flatMap((group) => group.options.map((option) => option.optionLabel + option.barLabel));
    expect(labels.join('')).not.toContain('幕');
    const ids = buildPlaceGroups(withVolumes()).flatMap((group) => group.options.map((option) => option.id));
    expect(ids.some((id) => id.includes('s1') || id.includes('s2'))).toBe(false);
  });

  it('沒有分卷：只有一組「全書」，依序是全書最後面、最前面、每一章後面', () => {
    const groups = buildPlaceGroups(flat());
    expect(groups).toHaveLength(1);
    expect(groups[0]!.heading).toBe('全書');
    expect(groups[0]!.options.map((option) => option.optionLabel)).toEqual([
      '放到全書最後面',
      '放到最前面',
      '放到『第一章　末班車』後面',
      '放到『第二章　雨夜的狐狸』後面',
      '放到『第三章　燈塔的信』後面',
    ]);
    expect(groups[0]!.options[0]!.barLabel).toBe('全書最後面');
    expect(groups[0]!.options[1]!.barLabel).toBe('最前面');
  });

  it('位置條與完成提示的位置字樣（字句定稿第 9、10 組）', () => {
    const find = (key: string) => findPlaceOption(withVolumes(), key)!;
    expect(find('end').barLabel).toBe('全書最後面（第二卷　燈塔）');
    expect(find('end').doneLabel).toBe('全書最後面');
    expect(find('top-start').barLabel).toBe('最上層最前面');
    expect(find('top-start').doneLabel).toBe('最上層最前面');
    expect(find('volume-start:v1').barLabel).toBe('第一卷　霧港最前面');
    expect(find('volume-end:v2').barLabel).toBe('第二卷　燈塔最後面');
    expect(find('volume-end:v2').doneLabel).toBe('第二卷　燈塔最後面');
    expect(find('after:c2').barLabel).toBe('『第二章　雨夜的狐狸』後面（第一卷　霧港）');
    expect(find('after:c2').doneLabel).toBe('『第二章　雨夜的狐狸』後面');
    expect(findPlaceOption(flat(), 'after:c3')!.barLabel).toBe('『第三章　燈塔的信』後面');
  });

  it('最後一個是不在卷裡的章：全書最後面只寫「全書最後面」，不掛卷名（字句定稿第 77 條）', () => {
    const nodes = [...withVolumes(), file('f1', '番外　站長的日記')];
    expect(findPlaceOption(nodes, 'end')!.barLabel).toBe('全書最後面');
  });

  it('第一卷前面有不在卷裡的章、卷後面也有：它們留在原本位置，各自可選「後面」（字句定稿第 79 條）', () => {
    const nodes = [file('a0', '序章　霧裡的燈'), ...withVolumes(), file('f1', '番外　站長的日記')];
    const groups = buildPlaceGroups(nodes);
    expect(groups.map((group) => group.heading)).toEqual([
      '全書',
      '最上層（不放在任何卷）',
      '第一卷　霧港',
      '第二卷　燈塔',
      '最上層（不放在任何卷）',
    ]);
    expect(groups[1]!.options.map((option) => option.optionLabel)).toEqual(['放到最上層最前面', '放到『序章　霧裡的燈』後面']);
    expect(groups[4]!.options.map((option) => option.optionLabel)).toEqual(['放到『番外　站長的日記』後面']);
    // 清單排列和目錄一致：每個選項插進去後，新章都落在預期的鄰居旁
    const after = insertImportedChapters(nodes, findPlaceOption(nodes, 'after:a0')!.place, imported(1))!;
    expect(order(after).slice(0, 3)).toEqual(['a0', 'new1', 'v1']);
  });

  it('空白書（目錄沒有任何卷或章）沒有位置清單', () => {
    expect(isBlankBook([])).toBe(true);
    expect(buildPlaceGroups([])).toEqual([]);
    expect(isBlankBook(flat())).toBe(false);
  });
});

describe('WO-170 插入位置（各位置、不插進幕中間）', () => {
  const place = (nodes: ChapterNode[], key: string) => findPlaceOption(nodes, key)!.place;

  it('全書最後面：放進最後一卷的最後', () => {
    const next = insertImportedChapters(withVolumes(), place(withVolumes(), 'end'), imported(2))!;
    expect(order(next)).toEqual(['v1', 'c1', 'c2', 'v2', 'c3', 'c4', 'new1', 'new2']);
    // 新章在第二卷裡面（父層是 v2），不在最上層
    expect(next[1]!.children!.map((node) => node.id)).toEqual(['c3', 'c4', 'new1', 'new2']);
  });

  it('全書最後面：最後是不在卷裡的章時，放在最上層最後', () => {
    const nodes = [...withVolumes(), file('f1', '番外　站長的日記')];
    const next = insertImportedChapters(nodes, place(nodes, 'end'), imported(1))!;
    expect(next.map((node) => node.id)).toEqual(['v1', 'v2', 'f1', 'new1']);
  });

  it('最上層最前面、某卷最前面、某卷最後面', () => {
    const top = insertImportedChapters(withVolumes(), place(withVolumes(), 'top-start'), imported(2))!;
    expect(top.map((node) => node.id)).toEqual(['new1', 'new2', 'v1', 'v2']);
    const volStart = insertImportedChapters(withVolumes(), place(withVolumes(), 'volume-start:v2'), imported(2))!;
    expect(volStart[1]!.children!.map((node) => node.id)).toEqual(['new1', 'new2', 'c3', 'c4']);
    const volEnd = insertImportedChapters(withVolumes(), place(withVolumes(), 'volume-end:v1'), imported(2))!;
    expect(volEnd[0]!.children!.map((node) => node.id)).toEqual(['c1', 'c2', 'new1', 'new2']);
  });

  it('某章後面：緊接在那一章（連同它的幕）之後，不落進幕之間', () => {
    const next = insertImportedChapters(withVolumes(), place(withVolumes(), 'after:c1'), imported(2))!;
    const volume1 = next[0]!;
    expect(volume1.children!.map((node) => node.id)).toEqual(['c1', 'new1', 'new2', 'c2']);
    // 第一章的兩幕原封不動，還在第一章裡
    expect(volume1.children![0]!.children!.map((node) => node.id)).toEqual(['s1', 's2']);
    // 新章都是章，不是幕，也沒有掛在任何章底下
    for (const id of ['new1', 'new2']) {
      const node = volume1.children!.find((child) => child.id === id)!;
      expect(node.type).toBe('file');
      expect(node.children ?? []).toEqual([]);
    }
  });

  it('每一個選項插進去，新章都是章，而且所有既有的幕都還掛在原本的章底下', () => {
    for (const nodes of [withVolumes(), flat(), [file('a0', '序章'), ...withVolumes(), file('f1', '番外')]]) {
      for (const group of buildPlaceGroups(nodes)) {
        for (const option of group.options) {
          const next = insertImportedChapters(nodes, option.place, imported(3))!;
          expect(next).not.toBeNull();
          const walk = (list: readonly ChapterNode[]): ChapterNode[] => list.flatMap((node) => [node, ...walk(node.children ?? [])]);
          const all = walk(next);
          expect(all.filter((node) => node.id.startsWith('new')).every((node) => node.type === 'file')).toBe(true);
          const chapterOf = (sceneId: string) => all.find((node) => node.children?.some((child) => child.id === sceneId))?.id;
          expect(chapterOf('s1')).toBe('c1');
          expect(chapterOf('s2')).toBe('c1');
          // 既有的章幕一個不少
          expect(all.filter((node) => !node.id.startsWith('new')).length).toBe(walk(nodes).length);
        }
      }
    }
  });

  it('沒有分卷：最前面與各章後面', () => {
    const start = insertImportedChapters(flat(), place(flat(), 'top-start'), imported(2))!;
    expect(start.map((node) => node.id)).toEqual(['new1', 'new2', 'c1', 'c2', 'c3']);
    const mid = insertImportedChapters(flat(), place(flat(), 'after:c2'), imported(1))!;
    expect(mid.map((node) => node.id)).toEqual(['c1', 'c2', 'new1', 'c3']);
    const end = insertImportedChapters(flat(), place(flat(), 'end'), imported(1))!;
    expect(end.map((node) => node.id)).toEqual(['c1', 'c2', 'c3', 'new1']);
  });

  it('空白書：直接成為最上層的章', () => {
    expect(insertImportedChapters([], { kind: 'end' }, imported(3))!.map((node) => node.id)).toEqual(['new1', 'new2', 'new3']);
  });

  it('位置對不上（章或卷已不存在）回 null，不亂放', () => {
    expect(insertImportedChapters(flat(), { kind: 'after', chapterId: 'nope' }, imported(1))).toBeNull();
    expect(insertImportedChapters(withVolumes(), { kind: 'volume-end', volumeId: 'nope' }, imported(1))).toBeNull();
  });

  it('空白書的判定看「有沒有章」：只剩空卷也算空白書，沒有位置清單', () => {
    const emptyVolumes = [volume('v1', '第一卷', []), volume('v2', '第二卷', [])];
    expect(isBlankBook(emptyVolumes)).toBe(true);
    expect(buildPlaceGroups(emptyVolumes)).toEqual([]);
    expect(isBlankBook(withVolumes())).toBe(false);
    // 放在最上層最後面，不替作者挑一卷；空卷原封不動
    const next = insertImportedChapters(emptyVolumes, { kind: 'top-end' }, imported(2))!;
    expect(next.map((node) => node.id)).toEqual(['v1', 'v2', 'new1', 'new2']);
  });
});

describe('WO-170 復原：匯入的章整批拿掉，作者的幕保住', () => {
  const made = (): ChapterNode[] => [
    file('c1', '第一章', [scene('s1', '原本的幕')]),
    file('new1', '匯入一'),
    file('new2', '匯入二'),
  ];
  const parents = sceneParentsOf(made());

  it('都沒動過：整批拿掉、其餘原樣', () => {
    const plan = planChapterUndo(made(), ['new1', 'new2'], parents);
    expect(plan.removed).toBe(2);
    expect(plan.nodes.map((node) => node.id)).toEqual(['c1']);
  });

  it('作者把原本的幕拖進匯入章：章拿掉，幕搬回原本的章，字還在', () => {
    const nodes = made();
    nodes[0] = { ...nodes[0]!, children: [] };
    nodes[1] = { ...nodes[1]!, children: [{ ...scene('s1', '原本的幕'), content: '作者的字' }] };
    const plan = planChapterUndo(nodes, ['new1', 'new2'], parents);
    expect(plan.nodes.map((node) => node.id)).toEqual(['c1']);
    expect(plan.nodes[0]!.children!.map((node) => node.id)).toEqual(['s1']);
    expect(plan.nodes[0]!.children![0]!.content).toBe('作者的字');
  });

  it('作者在匯入章下新增幕並寫字：章拿掉，新幕升成章留在原位，字還在', () => {
    const nodes = made();
    nodes[2] = { ...nodes[2]!, children: [{ ...scene('new-s', '新幕'), content: '作者新寫的字' }] };
    const plan = planChapterUndo(nodes, ['new1', 'new2'], parents);
    expect(plan.nodes.map((node) => node.id)).toEqual(['c1', 'new-s']);
    expect(plan.nodes[1]).toMatchObject({ type: 'file', content: '作者新寫的字' });
  });

  it('空白書：匯入後新增幕寫字再復原，匯入正文不殘留、新幕保留成獨立章', () => {
    const nodes: ChapterNode[] = [{ ...file('new1', '匯入一'), children: [{ ...scene('new-s', '新幕'), content: '作者新寫的字' }] }];
    const plan = planChapterUndo(nodes, ['new1'], {});
    expect(plan.nodes.map((node) => node.id)).toEqual(['new-s']);
    expect(JSON.stringify(plan.nodes)).not.toContain('匯入一');
  });

  it('原本的章已被作者刪掉：幕不丟，升成章留在匯入章原位', () => {
    const nodes: ChapterNode[] = [{ ...file('new1', '匯入一'), children: [scene('s1', '原本的幕')] }];
    const plan = planChapterUndo(nodes, ['new1'], { s1: 'c1' });
    expect(plan.nodes.map((node) => node.id)).toEqual(['s1']);
  });

  it('作者把匯入章搬到別處：仍依 id 拿掉；作者自己已刪掉的章略過', () => {
    const nodes = [volume('v1', '卷', [made()[1]!]), made()[0]!];
    const plan = planChapterUndo(nodes, ['new1', 'new2'], parents);
    expect(plan.removed).toBe(1);
    expect(plan.nodes[0]!.children).toEqual([]);
  });
});

describe('WO-170 單篇合併', () => {
  it('接在最後面；原本沒有換行結尾時補一個換行，兩段不黏在一起', () => {
    expect(mergedContent('【範例】原文', '【範例】匯入')).toEqual({
      content: '【範例】原文\n【範例】匯入',
      appended: '\n【範例】匯入',
    });
    expect(mergedContent('【範例】原文\n', '【範例】匯入').content).toBe('【範例】原文\n【範例】匯入');
    expect(mergedContent('', '【範例】匯入').content).toBe('【範例】匯入');
  });

  it('檔內的章名照原樣留在文字裡，預覽分隔線不寫進正文', () => {
    const imported = '第一章　來信\n【範例】信的內容\n第二章　回信\n【範例】回信的內容';
    const { content } = mergedContent('【範例】原文', imported);
    expect(content).toContain('第一章　來信');
    expect(content).toContain('第二章　回信');
    expect(content).not.toContain('從這裡開始是匯入的文字');
  });

  it('預覽用的結尾與開頭小段', () => {
    expect(mergeTail('短短的結尾\n\n')).toBe('短短的結尾');
    expect(mergeTail('字'.repeat(100), 10)).toBe(`……${'字'.repeat(10)}`);
    expect(mergeTail('')).toBe('');
    expect(mergeHead('字'.repeat(100), 10)).toBe(`${'字'.repeat(10)}……`);
    expect(mergeHead('\n開頭')).toBe('開頭');
  });
});
