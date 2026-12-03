/**
 * WO-149 返工 1：俯瞰取事件卡的來源。
 * 內建【範例】稿：`project.cards` 是「有定義的陣列」（含刪光後的空陣列）就是使用者資料的真相，
 * 不得把已刪的預設卡補回來；只有 `project.cards` 還是 `undefined`（尚未物化）時，才拿 DEMO_CARDS 當唯讀來源。
 */
import { DEMO_CARDS } from '../data/demoCards';
import type { DemoProject } from '../data/demo';
import { isBuiltinSampleBook } from '../domain/builtinSampleBook';
import type { TimelineCardInput } from '../domain/timeline';
import { getProjectCards, type SampleState } from '../state/sampleStore';

export function selectCards(project: DemoProject, state: SampleState): readonly TimelineCardInput[] {
  if (project.origin !== 'file' && isBuiltinSampleBook(project)) {
    return project.cards ?? DEMO_CARDS;
  }
  return project.cards ?? getProjectCards(state, project.id);
}
