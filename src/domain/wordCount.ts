import type { ChapterNode } from '../data/demo';

/**
 * 全 App 唯一的字數算法（WO-76，九方 2026-11-13 13:41、14:04 定案，對齊 Word「字數」）。
 *
 * - 中文字一字算 1；全形標點每個算 1，「……」「——」各是兩個符號，所以算 2。
 * - 英文一個單字算 1（iPhone、OK 各算 1），不逐字母算。
 * - 一串阿拉伯數字整串算 1（2026、3.5、1,000、12:30 各算 1）；只有小數點、千分位逗號（後面剛好三位數）、
 *   時間的冒號夾在兩段數字中間時，才算數字內部，不另算。
 * - 半形標點夾在中文裡、或在數字旁但不是數字內部（3,價格、1,2,3）時，每個算 1；
 *   黏在英文單字上的（OK,、let's、e-mail）不另算。
 * - 全形空白、半形空白、換行、空行都不算。
 *
 * 寫作頁本章與今天字數、首頁、統計、暫存、讀檔、另存重開、刪章提示、章節舊版，全部呼叫這一個函式。
 */
export function countWords(text: string): number {
  let total = 0;
  /** 目前這一段連在一起的「英數與半形符號」，遇到空白或中文時交給 countRun 計算。 */
  let run: string[] = [];
  const endRun = () => {
    if (run.length) total += countRun(run);
    run = [];
  };
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (WHITESPACE.test(ch)) {
      endRun();
      continue;
    }
    // 組字用的附加符號、異體字選擇符、零寬字元：不另算，也不切斷英文單字。
    if (INVISIBLE.test(ch)) continue;
    if (LATIN_WORD.test(ch)) {
      run.push(ch);
      continue;
    }
    if (
      ASCII_MARK.test(ch) ||
      (CURLY_APOSTROPHE.test(ch) && run.length > 0 && LATIN_WORD.test(run[run.length - 1]!) && LATIN_WORD.test(chars[i + 1] ?? ''))
    ) {
      // 半形符號，或英文單字中間的彎撇號（let’s）。
      run.push(ch);
      continue;
    }
    // 其餘都是中文字、全形標點、其他全形符號：一個算 1。
    endRun();
    total += 1;
  }
  endRun();
  return total;
}

/**
 * 依與 countWords 完全相同的規則將文字切分為計字詞元陣列；
 * 對任何字串 s 恆滿足 tokenizeWords(s).length === countWords(s)。
 */
export function tokenizeWords(text: string): string[] {
  const tokens: string[] = [];
  let run: string[] = [];
  const endRun = () => {
    if (run.length) tokens.push(...tokenizeRun(run));
    run = [];
  };
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!;
    if (WHITESPACE.test(ch)) {
      endRun();
      continue;
    }
    if (INVISIBLE.test(ch)) continue;
    if (LATIN_WORD.test(ch)) {
      run.push(ch);
      continue;
    }
    if (
      ASCII_MARK.test(ch) ||
      (CURLY_APOSTROPHE.test(ch) && run.length > 0 && LATIN_WORD.test(run[run.length - 1]!) && LATIN_WORD.test(chars[i + 1] ?? ''))
    ) {
      run.push(ch);
      continue;
    }
    endRun();
    tokens.push(ch);
  }
  endRun();
  return tokens;
}

/**
 * WO-147 H3：依「前一版的字數」加減這次改動，結果恆等於 countWords(after)。
 *
 * countWords 遇到空白就把前一串英數結算、重新開始，所以以空白分隔的兩段字數可以直接相加。
 * 這裡找出前後文字改動的範圍，往左右各擴到最近的空白（或文字邊界），
 * 只重算這一小段：countWords(after) = countWords(before) − countWords(改前那段) + countWords(改後那段)。
 * 整段都沒有空白的超長一段會退化成重算那一段，結果仍然一致。
 */
export function countWordsAfterEdit(before: string, after: string, beforeCount: number): number {
  if (before === after) return beforeCount;
  const min = Math.min(before.length, after.length);
  let start = 0;
  while (start < min && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
    endBefore -= 1;
    endAfter -= 1;
  }
  // 往左擴到空白之後（改動前面的字兩版相同，左界相同）；不拆開代理對（空白都在基本平面，邊界只會落在空白旁或文字邊界）。
  let left = start;
  while (left > 0 && !isWhitespaceUnit(before.charCodeAt(left - 1))) left -= 1;
  // 往右擴到空白之前（改動後面的字兩版相同，右界差距固定）。
  let rightBefore = endBefore;
  let rightAfter = endAfter;
  while (rightBefore < before.length && !isWhitespaceUnit(before.charCodeAt(rightBefore))) {
    rightBefore += 1;
    rightAfter += 1;
  }
  return (
    beforeCount -
    countWords(before.slice(left, rightBefore)) +
    countWords(after.slice(left, rightAfter))
  );
}

/**
 * WO-147 H3：這段文字算不算有字（等同 countWords(text) > 0），但見到第一個會被計字的字元就停，
 * 不把整段數完。空白、換行、組字附加符號、零寬字元不算；其餘任何字元至少算 1。
 */
export function hasCountableText(text: string): boolean {
  for (const ch of text) {
    if (WHITESPACE.test(ch) || INVISIBLE.test(ch)) continue;
    return true;
  }
  return false;
}

/** 這個節點與底下所有章、幕的正文有沒有任何會計字的字（等同 countBodyWords(node) > 0，但見到就停）。 */
export function hasBodyWords(node: ChapterNode): boolean {
  if (node.type !== 'folder' && hasCountableText(node.content ?? '')) return true;
  return (node.children ?? []).some(hasBodyWords);
}

/**
 * WO-147 H3：記住上一次的字數。同一章再次讀取時，只依這次改動加減，不從頭數整章。
 * 換章（key 不同）才整章數一次。
 */
export function createWordCountTracker() {
  let key: string | null = null;
  let text = '';
  let count = 0;
  return {
    read(nextKey: string, nextText: string): number {
      if (key !== nextKey) {
        key = nextKey;
        text = nextText;
        count = countWords(nextText);
      } else if (text !== nextText) {
        count = countWordsAfterEdit(text, nextText, count);
        text = nextText;
      }
      return count;
    },
  };
}

function isWhitespaceUnit(code: number): boolean {
  return WHITESPACE.test(String.fromCharCode(code));
}

/** 全書字數：每個卷、章、幕的名稱，加上章與幕的正文（與 Word 整份檔案計算的原則一致）。 */
export function countBookWords(nodes: readonly ChapterNode[]): number {
  return nodes.reduce((sum, node) => {
    const own = countWords(node.title ?? '') + (node.type === 'folder' ? 0 : countWords(node.content ?? ''));
    return sum + own + countBookWords(node.children ?? []);
  }, 0);
}

/** 一個節點與底下所有章、幕的正文字數，不含名稱（刪章提示用）。 */
export function countBodyWords(node: ChapterNode): number {
  const own = node.type === 'folder' ? 0 : countWords(node.content ?? '');
  return own + (node.children ?? []).reduce((sum, child) => sum + countBodyWords(child), 0);
}

/**
 * 計算一段連在一起的英數與半形符號（中間沒有空白、中文）。
 *
 * 1. 先切成「英數串」與「單一半形符號」。
 * 2. 數字內部符號併進數字：兩段純數字中間的「.」「:」，或後面剛好三位數的「,」（千分位）。
 *    所以 3.5、1,000、12:30 各算 1；1,2,3 的逗號不是千分位，數字與逗號各自算。
 * 3. 黏在英文單字上的半形符號不另算：夾在英數串之間且至少一邊是英文單字（e-mail、COVID-19、let's），
 *    併成同一個單字；在英文單字前後（OK,、(OK)）直接略過。
 * 4. 剩下的英數串各算 1，剩下的半形符號每個算 1。
 */
function countRun(chars: readonly string[]): number {
  type Piece = { kind: 'num' | 'word'; text: string } | { kind: 'mark'; text: string };
  const pieces: Piece[] = [];
  for (const ch of chars) {
    const last = pieces[pieces.length - 1];
    if (LATIN_WORD.test(ch)) {
      if (last && last.kind !== 'mark') {
        last.text += ch;
        if (!DIGIT.test(ch)) last.kind = 'word';
      } else {
        pieces.push({ kind: DIGIT.test(ch) ? 'num' : 'word', text: ch });
      }
    } else {
      pieces.push({ kind: 'mark', text: ch });
    }
  }

  // 2. 數字內部符號：num 符號 num → 一個 num。
  for (let i = 1; i + 1 < pieces.length; ) {
    const prev = pieces[i - 1]!;
    const mark = pieces[i]!;
    const next = pieces[i + 1]!;
    const internal =
      prev.kind === 'num' &&
      mark.kind === 'mark' &&
      next.kind === 'num' &&
      (mark.text === '.' || mark.text === ':' || (mark.text === ',' && next.text.length === 3));
    if (internal) {
      prev.text += mark.text + next.text;
      pieces.splice(i, 2);
    } else {
      i += 1;
    }
  }

  // 3. 黏在英文單字上的符號。
  let total = 0;
  for (let i = 0; i < pieces.length; ) {
    const piece = pieces[i]!;
    if (piece.kind !== 'mark') {
      total += 1;
      i += 1;
      continue;
    }
    let j = i;
    while (j < pieces.length && pieces[j]!.kind === 'mark') j += 1;
    const before = pieces[i - 1];
    const after = pieces[j];
    const touchesWord = before?.kind === 'word' || after?.kind === 'word';
    if (touchesWord) {
      // 夾在英數之間（e-mail、COVID-19）：併成一個單字，後面那段不再另算。
      if (before && after) j += 1;
    } else {
      total += j - i;
    }
    i = j;
  }
  return total;
}

/**
 * 將一段連在一起的英數與半形符號切分為計字詞元，邏輯與 countRun 完全對稱。
 */
function tokenizeRun(chars: readonly string[]): string[] {
  type Piece = { kind: 'num' | 'word' | 'mark'; text: string };
  const pieces: Piece[] = [];
  for (const ch of chars) {
    const last = pieces[pieces.length - 1];
    if (LATIN_WORD.test(ch)) {
      if (last && last.kind !== 'mark') {
        last.text += ch;
        if (!DIGIT.test(ch)) last.kind = 'word';
      } else {
        pieces.push({ kind: DIGIT.test(ch) ? 'num' : 'word', text: ch });
      }
    } else {
      pieces.push({ kind: 'mark', text: ch });
    }
  }

  // 數字內部符號併進數字（與 countRun 第 2 步相同）
  for (let i = 1; i + 1 < pieces.length; ) {
    const prev = pieces[i - 1]!;
    const mark = pieces[i]!;
    const next = pieces[i + 1]!;
    const internal =
      prev.kind === 'num' &&
      mark.kind === 'mark' &&
      next.kind === 'num' &&
      (mark.text === '.' || mark.text === ':' || (mark.text === ',' && next.text.length === 3));
    if (internal) {
      prev.text += mark.text + next.text;
      pieces.splice(i, 2);
    } else {
      i += 1;
    }
  }

  // 黏在英文單字上的符號併接或略過（與 countRun 第 3 步相同）
  const tokens: string[] = [];
  for (let i = 0; i < pieces.length; ) {
    const piece = pieces[i]!;
    if (piece.kind !== 'mark') {
      tokens.push(piece.text);
      i += 1;
      continue;
    }
    let j = i;
    while (j < pieces.length && pieces[j]!.kind === 'mark') j += 1;
    const before = pieces[i - 1];
    const after = pieces[j];
    const touchesWord = before?.kind === 'word' || after?.kind === 'word';
    if (touchesWord) {
      if (before && after) {
        let joinedMarks = '';
        for (let k = i; k < j; k += 1) {
          joinedMarks += pieces[k]!.text;
        }
        tokens[tokens.length - 1] = `${tokens[tokens.length - 1]}${joinedMarks}${after.text}`;
        j += 1;
      }
    } else {
      for (let k = i; k < j; k += 1) {
        tokens.push(pieces[k]!.text);
      }
    }
    i = j;
  }
  return tokens;
}

const WHITESPACE = /^[\s　]$/u;
const INVISIBLE = /^[\p{M}​-‍⁠﻿]$/u;
/** 半形的英文字母與數字，以及其他拼音文字的字母（café、Ελλάδα）。全形英數與中日韓文字不在內。 */
const LATIN_WORD = /^(?![ᄀ-ᇿ⺀-鿿ꥠ-꥿가-퟿豈-﫿＀-￯\u{20000}-\u{3ffff}])[\p{L}\p{N}]$/u;
const ASCII_MARK = /^[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]$/u;
const CURLY_APOSTROPHE = /^[‘’]$/u;
const DIGIT = /^[0-9]$/u;
