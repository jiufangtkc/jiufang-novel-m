import { describe, expect, it } from 'vitest';
import type { ChapterNode } from '../data/demo';
import {
  OUTLINE_SUMMARY_LIMIT,
  buildOutlineRows,
  canSaveSummary,
  clampSummaryInput,
  createOutlineMemo,
  hasOutlineChapters,
  isSummaryWithinLimit,
  normalizeSummary,
  openingPreview,
  summaryView,
} from './chapterOutline';
import { countBodyWords, countWords } from './wordCount';

const sixty = '字'.repeat(60);

function tree(): ChapterNode[] {
  return [
    {
      id: 'v1',
      type: 'folder',
      title: '第一卷',
      expanded: true,
      children: [
        {
          id: 'c1',
          type: 'file',
          title: '第一章',
          progress: 'Draft',
          content: '章正文。',
          sceneSummary: '  自寫摘要  ',
          children: [{ id: 's1', type: 'scene', title: '幕一', content: '幕正文三。', progress: 'Final' }],
        },
        { id: 'c2', type: 'file', title: '第二章', content: '' },
      ],
    },
    {
      id: 'v2',
      type: 'folder',
      title: '第二卷',
      expanded: false,
      children: [{ id: 'c3', type: 'file', title: '第三章', content: '藏著' }],
    },
  ];
}

describe('WO-148 開頭預覽', () => {
  it('空正文、只有空行都回空字串', () => {
    expect(openingPreview('')).toBe('');
    expect(openingPreview(undefined)).toBe('');
    expect(openingPreview('\n\n  \n　\n')).toBe('');
  });

  it('開頭空行之後才有字：從第一個字開始取', () => {
    expect(openingPreview('\n\n　　霧港的清晨。')).toBe('霧港的清晨。');
  });

  it('短正文整段放得下就不加「…」，換行改成空白', () => {
    expect(openingPreview('第一段。\n第二段。')).toBe('第一段。 第二段。');
  });

  it('超過上限被切斷，結尾加「…」，取到的字數不超過上限', () => {
    const preview = openingPreview('字'.repeat(200));
    expect(preview.endsWith('…')).toBe(true);
    expect(countWords(preview.slice(0, -1))).toBeLessThanOrEqual(OUTLINE_SUMMARY_LIMIT);
    expect(preview).toBe(`${'字'.repeat(60)}…`);
  });

  it('盡量在句末標點處切斷', () => {
    const text = `${'一'.repeat(40)}。${'二'.repeat(100)}`;
    expect(openingPreview(text)).toBe(`${'一'.repeat(40)}。…`);
  });

  it('句末太靠前（不到一半）就不在那裡切，改用字數上限', () => {
    const preview = openingPreview(`${'一'.repeat(5)}。${'二'.repeat(100)}`);
    expect(preview.startsWith('一一一一一。二')).toBe(true);
    expect(countWords(preview.slice(0, -1))).toBe(60);
  });

  it('只取該節點自己的正文，不併入底下幕', () => {
    const parent: ChapterNode[] = [
      { id: 'c', type: 'file', title: '章', content: '', children: [{ id: 's', type: 'scene', title: '幕', content: '幕才有字' }] },
    ];
    const rows = buildOutlineRows(parent);
    expect(rows[0]!.summary.kind).toBe('empty');
    expect(rows[1]!.summary).toEqual({ kind: 'preview', text: '幕才有字' });
  });

  it('正文改了預覽跟著改（因為沒寫進 sceneSummary）', () => {
    const before: ChapterNode[] = [{ id: 'c', type: 'file', title: '章', content: '舊的開頭。' }];
    const after: ChapterNode[] = [{ ...before[0]!, content: '新的開頭。' }];
    const memo = createOutlineMemo();
    expect(buildOutlineRows(before, memo)[0]!.summary.text).toBe('舊的開頭。');
    expect(buildOutlineRows(after, memo)[0]!.summary.text).toBe('新的開頭。');
    expect(after[0]!.sceneSummary).toBeUndefined();
  });
});

describe('WO-148 自寫摘要優先與空狀態', () => {
  it('自寫摘要優先於預覽', () => {
    const row = buildOutlineRows(tree()).find((item) => item.id === 'c1')!;
    expect(row.summary).toEqual({ kind: 'own', text: '自寫摘要' });
    expect(row.ownSummary).toBe('自寫摘要');
  });

  it('刪光（只剩空白）回到預覽；沒正文也沒摘要是 empty', () => {
    expect(summaryView('   \n ', '預覽…')).toEqual({ kind: 'preview', text: '預覽…' });
    expect(summaryView('', '')).toEqual({ kind: 'empty', text: '' });
    expect(summaryView(undefined, '')).toEqual({ kind: 'empty', text: '' });
  });

  it('卷不顯示預覽', () => {
    const rows = buildOutlineRows([{ id: 'v', type: 'folder', title: '卷', content: '卷的正文', children: [] }]);
    expect(rows[0]!.summary.kind).toBe('empty');
  });
});

describe('WO-148 摘要上限', () => {
  it('剛好 60 字可以，第 61 字被拒', () => {
    expect(isSummaryWithinLimit(sixty)).toBe(true);
    expect(clampSummaryInput(sixty, `${sixty}字`)).toEqual({ text: sixty, rejected: true });
    expect(clampSummaryInput(sixty.slice(1), sixty)).toEqual({ text: sixty, rejected: false });
  });

  it('全形標點算字', () => {
    const text = `${'字'.repeat(59)}，`;
    expect(countWords(text)).toBe(60);
    expect(isSummaryWithinLimit(text)).toBe(true);
    expect(clampSummaryInput(text, `${text}。`).rejected).toBe(true);
    expect(clampSummaryInput(`${'字'.repeat(58)}，`, `${'字'.repeat(58)}，，`).rejected).toBe(false);
  });

  it('空白與換行不算字，存檔前去首尾空白與換行', () => {
    expect(normalizeSummary('\n  前後有空白  \n')).toBe('前後有空白');
    expect(normalizeSummary('第一行\n第二行')).toBe('第一行 第二行');
    expect(isSummaryWithinLimit(`  ${sixty}  \n`)).toBe(true);
  });

  it('原本就超過上限時，只允許變短', () => {
    const over = '字'.repeat(70);
    expect(clampSummaryInput(over, '字'.repeat(65)).rejected).toBe(false);
    expect(clampSummaryInput(over, `${over}字`).rejected).toBe(true);
  });
});

describe('WO-148 返工：既有超長摘要的統一規則（不得比現有的更長且超過上限）', () => {
  const seventyFive = '字'.repeat(75);

  it('canSaveSummary：60 字內可存；超過但沒變長可存；超過且變長才拒絕', () => {
    expect(canSaveSummary(sixty, '')).toBe(true);
    expect(canSaveSummary(`${sixty}字`, '')).toBe(false);
    expect(canSaveSummary('字'.repeat(65), seventyFive)).toBe(true);
    expect(canSaveSummary(seventyFive, seventyFive)).toBe(true);
    expect(canSaveSummary('字'.repeat(76), seventyFive)).toBe(false);
    expect(canSaveSummary('字'.repeat(61), sixty)).toBe(false);
    expect(canSaveSummary('', seventyFive)).toBe(true);
    expect(canSaveSummary('字'.repeat(65), undefined)).toBe(false);
  });

  it('全形標點算字，空白與換行不算', () => {
    expect(canSaveSummary(`${'字'.repeat(59)}，`, '')).toBe(true);
    expect(canSaveSummary(`${'字'.repeat(60)}，`, '')).toBe(false);
    expect(canSaveSummary(`  ${sixty} \n`, '')).toBe(true);
  });

  it('輸入框與資料層結論一致：clampSummaryInput 接受的，canSaveSummary 也接受（以已存摘要為準）', () => {
    const cases: Array<[string, string, string]> = [
      [seventyFive, '字'.repeat(70), seventyFive],
      ['字'.repeat(65), '字'.repeat(66), seventyFive],
      ['字'.repeat(75), '字'.repeat(76), seventyFive],
      [sixty, `${sixty}字`, sixty],
      ['字'.repeat(59), sixty, ''],
    ];
    for (const [previous, next, stored] of cases) {
      const result = clampSummaryInput(previous, next, stored);
      expect(!result.rejected, `${previous.length}→${next.length}（已存 ${stored.length}）`).toBe(canSaveSummary(next, stored));
      expect(result.text).toBe(result.rejected ? previous : next);
    }
  });

  it('75 字刪到 65 字之後再多打一個（66 字）仍可，因為沒比已存的 75 字長', () => {
    expect(clampSummaryInput('字'.repeat(65), '字'.repeat(66), seventyFive).rejected).toBe(false);
    expect(clampSummaryInput('字'.repeat(75), '字'.repeat(76), seventyFive).rejected).toBe(true);
  });
});

describe('WO-148 大綱列', () => {
  it('順序與目錄樹一致，收合的卷底下不列', () => {
    expect(buildOutlineRows(tree()).map((row) => row.id)).toEqual(['v1', 'c1', 's1', 'c2', 'v2']);
    const expanded = tree();
    expanded[1]!.expanded = true;
    expect(buildOutlineRows(expanded).map((row) => row.id)).toEqual(['v1', 'c1', 's1', 'c2', 'v2', 'c3']);
  });

  it('搬移後的順序跟著樹走；已刪的節點本來就不在樹裡', () => {
    const moved = tree();
    const [first, second] = moved[0]!.children!;
    moved[0]!.children = [second!, first!];
    expect(buildOutlineRows(moved).map((row) => row.id)).toEqual(['v1', 'c2', 'c1', 's1', 'v2']);
    moved[0]!.children = [second!];
    expect(buildOutlineRows(moved).map((row) => row.id)).not.toContain('c1');
  });

  it('層級：卷 0、卷下的章 1、章下的幕 2', () => {
    expect(buildOutlineRows(tree()).map((row) => row.depth)).toEqual([0, 1, 2, 1, 0]);
  });

  it('進度狀態與標題帶出來', () => {
    const rows = buildOutlineRows(tree());
    expect(rows.find((row) => row.id === 'c1')).toMatchObject({ title: '第一章', progress: 'Draft' });
    expect(rows.find((row) => row.id === 's1')?.progress).toBe('Final');
  });

  it('字數：章含底下各幕、不含標題；卷為加總', () => {
    const nodes = tree();
    const rows = buildOutlineRows(nodes);
    expect(rows.find((row) => row.id === 'c1')!.words).toBe(countBodyWords(nodes[0]!.children![0]!));
    expect(rows.find((row) => row.id === 'c1')!.words).toBe(countWords('章正文。') + countWords('幕正文三。'));
    expect(rows.find((row) => row.id === 's1')!.words).toBe(countWords('幕正文三。'));
    expect(rows.find((row) => row.id === 'v1')!.words).toBe(countBodyWords(nodes[0]!));
    expect(rows.find((row) => row.id === 'v2')!.words).toBe(countWords('藏著'));
  });

  it('單篇只有一章、只有卷沒有章、完全空都不當機', () => {
    const single: ChapterNode[] = [{ id: 'only', type: 'file', title: '全文', content: '一些字' }];
    expect(buildOutlineRows(single)).toHaveLength(1);
    expect(hasOutlineChapters(single)).toBe(true);
    const onlyVolumes: ChapterNode[] = [{ id: 'v', type: 'folder', title: '卷', children: [] }];
    expect(buildOutlineRows(onlyVolumes)).toHaveLength(1);
    expect(hasOutlineChapters(onlyVolumes)).toBe(false);
    expect(buildOutlineRows([])).toEqual([]);
    expect(hasOutlineChapters([])).toBe(false);
  });

  it('記憶：同一個 id 與內容不重算；內容變了才重算', () => {
    let calls = 0;
    const memo = createOutlineMemo((text) => {
      calls += 1;
      return text.length;
    });
    const nodes = tree();
    buildOutlineRows(nodes, memo);
    const first = calls;
    expect(first).toBeGreaterThan(0);
    buildOutlineRows(nodes.map((node) => ({ ...node })), memo);
    expect(calls).toBe(first);
    const changed = tree();
    changed[0]!.children![1]!.content = '變了';
    buildOutlineRows(changed, memo);
    expect(calls).toBe(first + 1);
  });
});
