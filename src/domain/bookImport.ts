import type { ChapterNode, DemoProject } from '../data/demo';
import {
  BOOK_IMPORT_GROUP_BOOK,
  BOOK_IMPORT_GROUP_TOP,
  BOOK_IMPORT_OPT_END,
  BOOK_IMPORT_OPT_START,
  BOOK_IMPORT_OPT_TOP_START,
  BOOK_IMPORT_OPT_VOLUME_END,
  BOOK_IMPORT_OPT_VOLUME_START,
  BOOK_IMPORT_SINGLE_SEPARATE_PLACE,
  bookImportOptAfter,
} from '../copy/userFacing';
import { countNodes, insertNode, locateNode, withoutNode } from './chapterOps';

/**
 * WO-170 書內匯入：匯入的章要放在哪裡。只放在章與章之間（或卷首、卷尾、全書最前後），
 * 不會插進某一章的幕中間，所以位置清單裡沒有幕。
 */
export type ImportPlace =
  | { kind: 'end' }
  /** 最上層最前面；沒有分卷的書就是整本最前面。 */
  | { kind: 'top-start' }
  /** 最上層最後面（空白書用：目錄沒有章，即使留著空卷也放在最上層，不替作者挑一卷）。 */
  | { kind: 'top-end' }
  | { kind: 'volume-start'; volumeId: string }
  | { kind: 'volume-end'; volumeId: string }
  | { kind: 'after'; chapterId: string };

export interface PlaceOption {
  id: string;
  place: ImportPlace;
  /** 清單上的字，例如「放到全書最後面」。 */
  optionLabel: string;
  /** 位置條「會插在：」後面的字。 */
  barLabel: string;
  /** 完成提示「放在」後面的字。 */
  doneLabel: string;
  isDefault: boolean;
}

export interface PlaceGroup {
  id: string;
  heading: string;
  /** 卷名的小標前面要畫資料夾圖示。 */
  isVolume: boolean;
  options: PlaceOption[];
}

/** 空白書：目錄裡沒有任何章（即使留著空卷），不用選位置。 */
export function isBlankBook(nodes: readonly ChapterNode[]): boolean {
  return countNodes(nodes, 'file') === 0;
}

function hasVolumes(nodes: readonly ChapterNode[]): boolean {
  return nodes.some((node) => node.type === 'folder');
}

function endOption(nodes: readonly ChapterNode[]): PlaceOption {
  const last = nodes[nodes.length - 1];
  // 最後一個是卷：放進那一卷的最後；最後是不在卷裡的章，只寫「全書最後面」，不讓人誤以為放在某一卷裡。
  const bar = last?.type === 'folder' ? `全書最後面（${last.title}）` : '全書最後面';
  return {
    id: 'end',
    place: { kind: 'end' },
    optionLabel: BOOK_IMPORT_OPT_END,
    barLabel: bar,
    doneLabel: '全書最後面',
    isDefault: true,
  };
}

function afterOption(chapter: ChapterNode, volume: ChapterNode | null): PlaceOption {
  return {
    id: `after:${chapter.id}`,
    place: { kind: 'after', chapterId: chapter.id },
    optionLabel: bookImportOptAfter(chapter.title),
    barLabel: volume ? `『${chapter.title}』後面（${volume.title}）` : `『${chapter.title}』後面`,
    doneLabel: `『${chapter.title}』後面`,
    isDefault: false,
  };
}

/**
 * 選位置清單。只列卷與章；有分卷依序分組（全書、最上層、各卷、卷外的章照原本位置），
 * 沒有分卷的書只有一組「全書」。空白書沒有清單（回傳空陣列）。
 */
export function buildPlaceGroups(nodes: readonly ChapterNode[]): PlaceGroup[] {
  if (isBlankBook(nodes)) return [];
  const groups: PlaceGroup[] = [
    { id: 'book', heading: BOOK_IMPORT_GROUP_BOOK, isVolume: false, options: [endOption(nodes)] },
  ];
  if (!hasVolumes(nodes)) {
    groups[0]!.options.push({
      id: 'top-start',
      place: { kind: 'top-start' },
      optionLabel: BOOK_IMPORT_OPT_START,
      barLabel: '最前面',
      doneLabel: '最前面',
      isDefault: false,
    });
    for (const node of nodes) if (node.type === 'file') groups[0]!.options.push(afterOption(node, null));
    return groups;
  }
  let top: PlaceGroup = {
    id: 'top',
    heading: BOOK_IMPORT_GROUP_TOP,
    isVolume: false,
    options: [
      {
        id: 'top-start',
        place: { kind: 'top-start' },
        optionLabel: BOOK_IMPORT_OPT_TOP_START,
        barLabel: '最上層最前面',
        doneLabel: '最上層最前面',
        isDefault: false,
      },
    ],
  };
  groups.push(top);
  for (const node of nodes) {
    if (node.type === 'file') {
      top.options.push(afterOption(node, null));
      continue;
    }
    if (node.type !== 'folder') continue;
    const options: PlaceOption[] = [
      {
        id: `volume-start:${node.id}`,
        place: { kind: 'volume-start', volumeId: node.id },
        optionLabel: BOOK_IMPORT_OPT_VOLUME_START,
        barLabel: `${node.title}最前面`,
        doneLabel: `${node.title}最前面`,
        isDefault: false,
      },
    ];
    for (const child of node.children ?? []) if (child.type === 'file') options.push(afterOption(child, node));
    options.push({
      id: `volume-end:${node.id}`,
      place: { kind: 'volume-end', volumeId: node.id },
      optionLabel: BOOK_IMPORT_OPT_VOLUME_END,
      barLabel: `${node.title}最後面`,
      doneLabel: `${node.title}最後面`,
      isDefault: false,
    });
    groups.push({ id: `volume:${node.id}`, heading: node.title, isVolume: true, options });
    // 卷後面接著的、不在卷裡的章，另開一組「最上層」，維持它們在目錄裡的位置。
    top = { id: `top-after:${node.id}`, heading: BOOK_IMPORT_GROUP_TOP, isVolume: false, options: [] };
    groups.push(top);
  }
  return groups.filter((group) => group.options.length > 0);
}

/** 單篇「另外放成新的章」的位置（這篇後面）。 */
export function singleSeparateOption(chapterId: string): PlaceOption {
  return {
    id: 'single-after',
    place: { kind: 'after', chapterId },
    optionLabel: '',
    barLabel: BOOK_IMPORT_SINGLE_SEPARATE_PLACE,
    doneLabel: '這篇後面',
    isDefault: true,
  };
}

/** 找回某個位置對應的選項（位置被改掉、章不見了就回 null）。 */
export function findPlaceOption(nodes: readonly ChapterNode[], id: string): PlaceOption | null {
  for (const group of buildPlaceGroups(nodes)) {
    const found = group.options.find((option) => option.id === id);
    if (found) return found;
  }
  return null;
}

/**
 * 把一批章插進目錄。回傳新目錄；位置對不上（章或卷已不存在）回 null。
 * 新章一律是最上層或卷內的「章」節點，不會落在別章的幕之間。
 */
export function insertImportedChapters(
  nodes: readonly ChapterNode[],
  place: ImportPlace,
  chapters: readonly ChapterNode[],
): ChapterNode[] | null {
  let parentId: string | null = null;
  let index = 0;
  switch (place.kind) {
    case 'top-start':
      index = 0;
      break;
    case 'top-end':
      index = nodes.length;
      break;
    case 'end': {
      const last = nodes[nodes.length - 1];
      if (last?.type === 'folder') {
        parentId = last.id;
        index = last.children?.length ?? 0;
      } else {
        index = nodes.length;
      }
      break;
    }
    case 'volume-start':
    case 'volume-end': {
      const volume = nodes.find((node) => node.id === place.volumeId && node.type === 'folder');
      if (!volume) return null;
      parentId = volume.id;
      index = place.kind === 'volume-start' ? 0 : (volume.children?.length ?? 0);
      break;
    }
    case 'after': {
      const at = locateNode(nodes, place.chapterId);
      if (!at) return null;
      parentId = at.parentId;
      index = at.index + 1;
      break;
    }
  }
  let next: ChapterNode[] | null = [...nodes];
  chapters.forEach((chapter, offset) => {
    if (next) next = insertNode(next, parentId, index + offset, chapter);
  });
  return next;
}

/**
 * 復原：這次匯入的章整批拿掉，不論作者之後有沒有校字。
 * 作者在 10 秒內搬進匯入章、或在匯入章下新增的幕不能丟：
 * 原本就在書裡的幕，原本的章還在就搬回去（接在那一章最後面）；
 * 其餘（新寫的幕、原本的章已不在）留在匯入章原來的位置，成為那一層的獨立章。
 */
export interface ImportUndoPlan {
  nodes: ChapterNode[];
  /** 拿掉的匯入章數。 */
  removed: number;
}

export function planChapterUndo(
  nodes: readonly ChapterNode[],
  ids: readonly string[],
  sceneParents: Readonly<Record<string, string>>,
): ImportUndoPlan {
  const importedIds = new Set(ids);
  let next: ChapterNode[] = [...nodes];
  let removed = 0;
  for (const id of ids) {
    const at = locateNode(next, id);
    const node = findNodeById(next, id);
    if (!at || !node) continue; // 作者已自行刪掉（走一般刪除）
    const rest = withoutNode(next, id);
    if (!rest) continue;
    let without: ChapterNode[] = rest;
    removed += 1;
    const stay: ChapterNode[] = [];
    for (const child of node.children ?? []) {
      const homeId = sceneParents[child.id];
      const home: ChapterNode | null = homeId && !importedIds.has(homeId) ? findNodeById(without, homeId) : null;
      const moved: ChapterNode[] | null = home ? insertNode(without, home.id, home.children?.length ?? 0, child) : null;
      if (moved) without = moved;
      else stay.push(child);
    }
    stay.forEach((child, offset) => {
      // 幕不能直接放在卷或最上層，升成章（標題、正文、幕摘要等都原樣保留）。
      const asChapter: ChapterNode = { ...child, type: 'file', progress: child.progress ?? 'Draft' };
      const placed = insertNode(without, at.parentId, at.index + offset, asChapter);
      if (placed) without = placed;
    });
    next = without;
  }
  return { nodes: next, removed };
}

/** 匯入當下，每一個幕原本屬於哪一章（復原時搬回去用）。 */
export function sceneParentsOf(nodes: readonly ChapterNode[]): Record<string, string> {
  const map: Record<string, string> = {};
  const walk = (list: readonly ChapterNode[]) => {
    for (const node of list) {
      if (node.type === 'file') (node.children ?? []).forEach((child) => (map[child.id] = node.id));
      if (node.children) walk(node.children);
    }
  };
  walk(nodes);
  return map;
}

function findNodeById(nodes: readonly ChapterNode[], id: string): ChapterNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    const inner = node.children ? findNodeById(node.children, id) : null;
    if (inner) return inner;
  }
  return null;
}

/** 單篇合併：接在這篇最後面。原本有字而且沒有換行結尾，先補一個換行，兩段不會黏在一起。 */
export function mergedContent(existing: string, imported: string): { content: string; appended: string } {
  const joint = existing !== '' && !existing.endsWith('\n') ? '\n' : '';
  const appended = joint + imported;
  return { content: existing + appended, appended };
}

/** 合併預覽用：原本結尾的一小段（最後幾行，不超過 limit 字）。 */
export function mergeTail(existing: string, limit = 60): string {
  const trimmed = existing.replace(/\s+$/u, '');
  if (trimmed === '') return '';
  const chars = Array.from(trimmed);
  if (chars.length <= limit) return trimmed;
  return `……${chars.slice(chars.length - limit).join('')}`;
}

/** 合併預覽用：匯入文字的開頭一小段。 */
export function mergeHead(imported: string, limit = 80): string {
  const chars = Array.from(imported.replace(/^\s+/u, ''));
  if (chars.length <= limit) return chars.join('');
  return `${chars.slice(0, limit).join('')}……`;
}

export type BookShape = NonNullable<DemoProject['shape']>;
