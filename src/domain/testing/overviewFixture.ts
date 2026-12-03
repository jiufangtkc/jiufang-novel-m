/** WO-149 測試用的【範例】資料（程式組出，不含任何真實稿件）。 */
import type { ChapterNode } from '../../data/demo';
import type { FileCard } from '../../db/projectFile';
import { CATEGORY_TIMELINE } from '../cardCategories';

export function sampleNodes(): ChapterNode[] {
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '【範例】第一卷　霧港',
      expanded: false,
      sceneSummary: '卷摘要',
      children: [
        {
          id: 'c1',
          type: 'file',
          title: '第一章　清晨的書房',
          progress: 'Final',
          content: '清晨的書房很安靜。',
          sceneSummary: '主角醒來',
          children: [
            { id: 's1', type: 'scene', title: '第一幕', content: '一二三四五', progress: 'Draft' },
            { id: 's2', type: 'scene', title: '第二幕', content: '六七八', sceneSummary: '幕摘要' },
          ],
        },
        { id: 'c2', type: 'file', title: '第二章　偵探上岸', progress: '1st Edit', content: '偵探上岸了。' },
      ],
    },
    {
      id: 'v2',
      type: 'folder',
      title: '【範例】第二卷',
      children: [{ id: 'c3', type: 'file', title: '第三章　十年前的火', content: '' }],
    },
  ];
}

export function eventCard(id: string, over: Partial<FileCard> = {}): FileCard {
  return {
    id,
    parent_id: null,
    category: CATEGORY_TIMELINE,
    title: `【範例】事件 ${id}`,
    content: '',
    color: '#3C3F41',
    is_collapsed: 0,
    sort_order: 0,
    ...over,
  } as FileCard;
}

/** 約 N 章的長稿：每 10 章一卷，每章 2 幕，每 4 章 1 個事件。 */
export function longNodes(chapters: number): ChapterNode[] {
  const volumes: ChapterNode[] = [];
  for (let v = 0; v * 10 < chapters; v += 1) {
    const children: ChapterNode[] = [];
    for (let k = 0; k < 10 && v * 10 + k < chapters; k += 1) {
      const n = v * 10 + k + 1;
      children.push({
        id: `lc${n}`,
        type: 'file',
        title: `第${n}章　【範例】`,
        content: '範例正文。'.repeat(30),
        children: [
          { id: `lc${n}-a`, type: 'scene', title: '第一幕', content: '範例幕。'.repeat(10) },
          { id: `lc${n}-b`, type: 'scene', title: '第二幕', content: '範例幕。'.repeat(10) },
        ],
      });
    }
    volumes.push({ id: `lv${v + 1}`, type: 'folder', title: `第${v + 1}卷`, children });
  }
  return volumes;
}

export function longEvents(chapters: number): FileCard[] {
  const cards: FileCard[] = [];
  for (let n = 1; n <= chapters; n += 4) {
    cards.push(eventCard(`le${n}`, { sort_order: n, timelineOrder: cards.length + 1, chapterId: `lc${n}`, storyTime: `第 ${n} 日` }));
  }
  return cards;
}
