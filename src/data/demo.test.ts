import { describe, expect, it } from 'vitest';
import { changeGoal, countAchievements, glowing } from '../domain/dailyGoal';
import { countWords } from '../domain/wordCount';
import { createDemoSchedule, demoParagraph, findNode, updateNode, updateNodeShared, type ChapterNode } from './demo';

describe('範例資料', () => {
  const now = new Date('2026-10-29T01:28:00.000Z');

  it('內文都標了範例，而且今天 300 字、目標 1000，尚未達標', () => {
    expect(demoParagraph('第一章', 1).startsWith('【範例】')).toBe(true);
    const schedule = createDemoSchedule(now);
    expect(schedule.open?.dayKey).toBe('2026-10-29');
    expect(schedule.open?.wordCount).toBe(300);
    expect(glowing(schedule)).toBe(false);
    expect(countAchievements(schedule.settled)).toBe(5);
    expect(countWords(demoParagraph('第一章', 1))).toBeGreaterThan(20);
  });

  it('改低今天的目標會發光，已經算好的次數不變', () => {
    const before = createDemoSchedule(now);
    const frozen = before.settled.map((day) => ({ ...day }));
    const after = changeGoal(before, 300, now);
    expect(glowing(after)).toBe(true);
    expect(after.settled).toEqual(frozen);
    expect(countAchievements(after.settled)).toBe(5);
  });
});

describe('WO-148 updateNodeShared：只複製從根到目標的路徑', () => {
  const tree = (): ChapterNode[] => [
    {
      id: 'v1',
      type: 'folder',
      title: '卷一',
      children: [
        { id: 'c1', type: 'file', title: '章一', children: [{ id: 's1', type: 'scene', title: '幕一' }] },
        { id: 'c2', type: 'file', title: '章二', children: [{ id: 's2', type: 'scene', title: '幕二' }] },
      ],
    },
    { id: 'v2', type: 'folder', title: '卷二', children: [{ id: 'c3', type: 'file', title: '章三' }] },
  ];

  it('目標路徑上的節點是新物件，沒有包含目標的分枝（含有子節點的章）與兄弟維持原物件', () => {
    const before = tree();
    const next = updateNodeShared(before, 's1', (node) => ({ ...node, sceneSummary: '摘要' }));
    expect(next).not.toBe(before);
    expect(findNode(next, 's1')?.sceneSummary).toBe('摘要');
    expect(next[0]).not.toBe(before[0]);
    expect(next[0]!.children![0]).not.toBe(before[0]!.children![0]);
    expect(next[0]!.children![1]).toBe(before[0]!.children![1]);
    expect(next[1]).toBe(before[1]);
    expect(before[0]!.children![0]!.children![0]!.sceneSummary).toBeUndefined();
  });

  it('更新章本身時，底下的幕維持原物件', () => {
    const before = tree();
    const next = updateNodeShared(before, 'c2', (node) => ({ ...node, sceneSummary: '章摘要' }));
    expect(findNode(next, 'c2')?.sceneSummary).toBe('章摘要');
    expect(findNode(next, 's2')).toBe(findNode(before, 's2'));
    expect(next[0]!.children![0]).toBe(before[0]!.children![0]);
  });

  it('找不到目標時回傳同一個陣列', () => {
    const before = tree();
    expect(updateNodeShared(before, '不存在', (node) => ({ ...node }))).toBe(before);
  });

  it('結果與既有 updateNode 內容相同', () => {
    const before = tree();
    const patch = (node: ChapterNode): ChapterNode => ({ ...node, title: '改名' });
    expect(updateNodeShared(before, 's2', patch)).toEqual(updateNode(before, 's2', patch));
  });
});
