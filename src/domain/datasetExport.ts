import {
  DATASET_FILENAME_LABEL,
  DATASET_FILENAME_SELECTED,
  DATASET_UNTITLED_CARD,
  datasetChapterLine,
  datasetStoryOrderLine,
  datasetStoryTimeLine,
} from '../copy/datasetExportCopy';
import type { ChapterNode } from '../data/demo';
import type { DemoCard } from '../data/demoCards';
import type { FileCard } from '../db/projectFile';
import { sanitizeDbBasename } from './bookTitle';
import { CATEGORY_TIMELINE, resolveVisibleCategories } from './cardCategories';
import { buildCardTree, type CardTreeNode } from './cards';
import { localStamp } from './fullTextExport';
import { buildChapterIndex } from './timeline';

/**
 * WO-153：資料集匯出（Word）的內容規劃。純函式，不碰 .db、不寫事件。
 *
 * - 分類清單只取 resolveVisibleCategories（不含 ai_chat 等隱藏分類）。
 * - 只讀「活著的」卡片（呼叫端傳進來的 cards）；最近刪除的 deletedCards 不會經過這裡。
 * - 各分類內用 buildCardTree 的前序走訪（根卡依 sort_order，子卡在母卡之後，level 0..2），與畫面展開狀態無關。
 * - 不輸出 color、extraColumns、id、parent_id、is_collapsed。
 */

export type DatasetScope = 'all' | 'selected';

export interface DatasetCategoryOption {
  /** 分類代碼。 */
  id: string;
  /** 目前顯示名稱。 */
  name: string;
  /** 這個分類目前活著的卡片張數（含子卡）。 */
  count: number;
}

export interface DatasetCardEntry {
  level: number;
  /** 卡名；去掉首尾空白後是空的就用後備字。 */
  title: string;
  /** 內容原文（不 trim，保留換行與空行）。 */
  content: string;
  /** 時間軸補充行（只有有值才有）。 */
  supplements: string[];
}

export interface DatasetSection {
  categoryId: string;
  categoryName: string;
  cards: DatasetCardEntry[];
}

export interface DatasetPlan {
  bookTitle: string;
  /** 範圍實際選到的可見分類（依畫面順序），不論有沒有卡。 */
  chosen: Array<{ id: string; name: string }>;
  /** 有卡的分類，依畫面順序。 */
  sections: DatasetSection[];
  /** 要輸出的卡片總數。0 代表沒有可輸出的內容。 */
  cardCount: number;
}

export interface DatasetSource {
  cards: readonly FileCard[];
  categoryOrder: string | null;
  categoriesMeta: string;
}

type CardLike = FileCard | DemoCard;

/** 勾選清單用的可見分類（順序與資料集畫面相同），帶活卡張數。 */
export function datasetCategoryOptions(source: DatasetSource): DatasetCategoryOption[] {
  const counts = new Map<string, number>();
  for (const card of source.cards) counts.set(card.category, (counts.get(card.category) ?? 0) + 1);
  return resolveVisibleCategories({
    categoryOrder: source.categoryOrder,
    categoriesMeta: source.categoriesMeta,
    cards: source.cards,
  }).map((item) => ({ id: item.id, name: item.name, count: counts.get(item.id) ?? 0 }));
}

/** 只留下目前還存在的分類代碼（清單開著時分類被刪除或改名用）。 */
export function pruneDatasetSelection(
  options: readonly DatasetCategoryOption[],
  selected: ReadonlySet<string>,
): Set<string> {
  const exists = new Set(options.map((item) => item.id));
  return new Set([...selected].filter((id) => exists.has(id)));
}

/** 範圍選到的分類所含卡片張數（scope = 'all' 即全部可見分類）。 */
export function countDatasetCards(
  options: readonly DatasetCategoryOption[],
  scope: DatasetScope,
  selected: ReadonlySet<string>,
): number {
  let total = 0;
  for (const item of options) if (scope === 'all' || selected.has(item.id)) total += item.count;
  return total;
}

function flatten(nodes: readonly CardTreeNode[], out: Array<{ card: CardLike; level: number }> = []) {
  for (const node of nodes) {
    out.push({ card: node.card, level: node.level });
    flatten(node.children, out);
  }
  return out;
}

function entryOf(
  card: CardLike,
  level: number,
  categoryId: string,
  chapters: ReadonlyMap<string, { title: string }>,
): DatasetCardEntry {
  const trimmed = card.title.replace(/\r\n|\r|\n/g, ' ').trim();
  const supplements: string[] = [];
  if (categoryId === CATEGORY_TIMELINE) {
    const storyTime = typeof card.storyTime === 'string' ? card.storyTime.trim() : '';
    if (storyTime !== '') supplements.push(datasetStoryTimeLine(storyTime));
    const chapter = card.chapterId != null ? chapters.get(card.chapterId) : undefined;
    const chapterTitle = chapter?.title.trim() ?? '';
    if (chapterTitle !== '') supplements.push(datasetChapterLine(chapterTitle));
    const order = card.timelineOrder;
    if (typeof order === 'number' && Number.isInteger(order) && order >= 0) {
      supplements.push(datasetStoryOrderLine(order + 1));
    }
  }
  return {
    level,
    title: trimmed === '' ? DATASET_UNTITLED_CARD : trimmed,
    content: card.content,
    supplements,
  };
}

/**
 * 排出要輸出的內容。scope = 'all' 等於當時所有可見分類；'selected' 只保留勾選且仍存在的可見分類。
 * 沒有活卡的分類整段略過（不出大標題）。
 */
export function planDatasetExport(input: {
  bookTitle: string;
  source: DatasetSource;
  /** 只為了把 chapterId 譯成章名；找不到的章就不寫那一行，也不印內部代號。 */
  nodes?: readonly ChapterNode[];
  scope: DatasetScope;
  selected?: ReadonlySet<string>;
}): DatasetPlan {
  const { source } = input;
  const options = datasetCategoryOptions(source);
  const picked = input.selected ?? new Set<string>();
  const chosen = options.filter((item) => input.scope === 'all' || picked.has(item.id));
  const chapters = buildChapterIndex(input.nodes ?? []);
  const sections: DatasetSection[] = [];
  let cardCount = 0;
  for (const category of chosen) {
    if (category.count === 0) continue;
    const entries = flatten(buildCardTree(source.cards as readonly DemoCard[], category.id)).map(({ card, level }) =>
      entryOf(card, level, category.id, chapters),
    );
    if (entries.length === 0) continue;
    sections.push({ categoryId: category.id, categoryName: category.name, cards: entries });
    cardCount += entries.length;
  }
  return {
    bookTitle: input.bookTitle,
    chosen: chosen.map((item) => ({ id: item.id, name: item.name })),
    sections,
    cardCount,
  };
}

const FILENAME_MAX_TOTAL_BYTES = 255;

/**
 * 檔名：整份「書名_資料集_時間戳.docx」；只選一個分類「書名_資料集_分類名_時間戳.docx」；
 * 選兩個以上「書名_資料集_自選分類_時間戳.docx」。書名與分類名都經 sanitizeDbBasename；
 * 完整檔名超過 255 位元組時先縮短書名，不夠再縮短分類名。
 */
export function datasetExportFilename(
  title: string,
  scope: DatasetScope,
  chosen: ReadonlyArray<{ name: string }>,
  now = new Date(),
): string {
  const encoder = new TextEncoder();
  let base = sanitizeDbBasename(title);
  let label: string | null = null;
  if (scope === 'selected') {
    label = chosen.length === 1 ? sanitizeDbBasename(chosen[0]!.name) : DATASET_FILENAME_SELECTED;
  }
  const build = () =>
    `${base}_${DATASET_FILENAME_LABEL}${label === null ? '' : `_${label}`}_${localStamp(now)}.docx`;
  const shrink = (value: string) => sanitizeDbBasename(Array.from(value).slice(0, -1).join(''));
  while (encoder.encode(build()).length > FILENAME_MAX_TOTAL_BYTES && Array.from(base).length > 1) {
    base = shrink(base);
  }
  if (chosen.length === 1 && scope === 'selected') {
    while (encoder.encode(build()).length > FILENAME_MAX_TOTAL_BYTES && Array.from(label!).length > 1) {
      label = shrink(label!);
    }
  }
  return build();
}
