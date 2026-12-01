import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRevealScheduler } from './caret';
import { CARET_CHUNK_CHARS, CARET_INLINE_GAP_CHARS, measureCaret, visibleTextWindow } from './caretLayout';
import { sameWritingChrome } from './useWritingKeyboard';

/** 程式產生的【範例】長章：每段一行（約 30 字），共 N 段。 */
function sampleChapter(paragraphs: number): string {
  const line = '【範例】這是一段用程式產生的測試文字，不是任何人的稿子。';
  return Array.from({ length: paragraphs }, (_, i) => `${line}${i}`).join('\n');
}

const LINE_HEIGHT = 28;

/** 假的文件：鏡像的高度＝游標前換行數 × 行高（每個換行就多一行），並記下每次放進鏡像的字數。 */
function installFakeDom() {
  const mirrorLengths: number[] = [];
  vi.stubGlobal('getComputedStyle', () => ({
    lineHeight: `${LINE_HEIGHT}px`,
    paddingTop: '0px',
    width: '300px',
    fontSize: '16px',
  }));
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      const node: Record<string, unknown> = {
        tag,
        style: {},
        parent: null,
        children: [] as unknown[],
        _text: '',
        appendChild(child: Record<string, unknown>) {
          child.parent = node;
          (node.children as unknown[]).push(child);
        },
        remove() {},
      };
      Object.defineProperty(node, 'textContent', {
        get: () => node._text,
        set: (value: string) => {
          node._text = value;
          if (tag === 'div') mirrorLengths.push(value.length);
        },
      });
      Object.defineProperty(node, 'offsetTop', {
        get: () => {
          const parent = node.parent as { _text: string } | null;
          return parent ? (parent._text.split('\n').length - 1) * LINE_HEIGHT : 0;
        },
      });
      Object.defineProperty(node, 'offsetHeight', { get: () => LINE_HEIGHT });
      return node;
    },
    body: { appendChild: () => undefined },
  });
  return mirrorLengths;
}

function fakeTextarea(value: string, caret: number) {
  return {
    value,
    selectionStart: caret,
    selectionEnd: caret,
    scrollTop: 0,
    clientHeight: 600,
  } as unknown as HTMLTextAreaElement;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('WO-147 H1：游標量測不再把整段前文拿去排版', () => {
  it('十萬字章末量游標：位置正確，每次放進鏡像的字數都遠小於前文', () => {
    const mirrorLengths = installFakeDom();
    const text = sampleChapter(3300);
    expect(text.length).toBeGreaterThan(100_000);
    const el = fakeTextarea(text, text.length);
    // 先在章中補量（模擬開章後背景補完），再量章末。
    el.selectionStart = el.selectionEnd = Math.floor(text.length / 2);
    let measured = measureCaret(el);
    expect(measured).not.toBeNull();
    el.selectionStart = el.selectionEnd = text.length;
    measured = measureCaret(el);
    expect(measured).not.toBeNull();
    const expectedTop = (text.split('\n').length - 1) * LINE_HEIGHT;
    expect(measured!.top).toBe(expectedTop);
    // 沒有任何一次把「游標前整段前文」放進鏡像；每次最多一個段落邊界區塊加一小段。
    const biggest = Math.max(...mirrorLengths);
    expect(biggest).toBeLessThan(CARET_CHUNK_CHARS + 200);
    expect(biggest).toBeLessThan(text.length / 10);
  });

  it('接著再打一個字：只重排游標所在那一段，不再重量前面的段落', () => {
    const mirrorLengths = installFakeDom();
    const base = sampleChapter(3300);
    const el = fakeTextarea(base, base.length);
    measureCaret(el);
    mirrorLengths.length = 0;
    const typed = `${base}字`;
    (el as unknown as { value: string }).value = typed;
    el.selectionStart = el.selectionEnd = typed.length;
    const measured = measureCaret(el);
    expect(measured!.top).toBe((typed.split('\n').length - 1) * LINE_HEIGHT);
    expect(mirrorLengths).toHaveLength(1);
    expect(mirrorLengths[0]).toBeLessThan(200);
  });

  it('改到前面的段落後，位置仍然正確（只丟掉改動之後的快取）', () => {
    installFakeDom();
    const base = sampleChapter(1200);
    const el = fakeTextarea(base, base.length);
    measureCaret(el);
    const edited = `新增一行\n${base}`;
    (el as unknown as { value: string }).value = edited;
    el.selectionStart = el.selectionEnd = edited.length;
    expect(measureCaret(el)!.top).toBe((edited.split('\n').length - 1) * LINE_HEIGHT);
  });

  it('打字當下遇到還沒量過的大段前文：回傳 null 交給瀏覽器，背景分段補量', () => {
    vi.useFakeTimers();
    const mirrorLengths = installFakeDom();
    const text = sampleChapter(3000);
    expect(text.length).toBeGreaterThan(CARET_INLINE_GAP_CHARS * 2);
    const el = fakeTextarea(text, text.length);
    expect(measureCaret(el, { deferLarge: true })).toBeNull();
    expect(mirrorLengths).toHaveLength(0);
    vi.runAllTimers();
    // 補量完成後，同一次量測不再需要排版整段前文。
    const measured = measureCaret(el, { deferLarge: true });
    expect(measured).not.toBeNull();
    expect(measured!.top).toBe((text.split('\n').length - 1) * LINE_HEIGHT);
    expect(Math.max(...mirrorLengths)).toBeLessThan(CARET_CHUNK_CHARS + 200);
  });

  it('只畫看得見的一段：十萬字章只回傳一小段範圍', () => {
    installFakeDom();
    const text = sampleChapter(3300);
    expect(text.length).toBeGreaterThan(100_000);
    const el = fakeTextarea(text, 0);
    (el as unknown as { scrollTop: number }).scrollTop = 30_000;
    const view = visibleTextWindow(el);
    expect(view.end - view.start).toBeLessThan(text.length / 4);
    expect(view.start).toBeGreaterThan(0);
    expect(text[view.start - 1]).toBe('\n');
    expect(view.top).toBeLessThanOrEqual(30_000);
  });
});

describe('WO-147 H1：排程（同一幀只量一次、條件）', () => {
  function setupEnv(options: { pointerFine: boolean; keyboard: boolean }) {
    const frames: Array<() => void> = [];
    const textarea = fakeTextarea('x'.repeat(50), 50);
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const classes = new Set(options.keyboard ? ['keyboard-open'] : []);
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: options.pointerFine }),
      innerHeight: 800,
      visualViewport: { height: 800 },
    });
    const calls: string[] = [];
    vi.stubGlobal('document', {
      activeElement: textarea,
      documentElement: { classList: { contains: (name: string) => classes.has(name) } },
      createElement: () => {
        calls.push('mirror');
        return {
          style: {},
          appendChild: () => undefined,
          remove: () => undefined,
          offsetTop: 0,
          offsetHeight: LINE_HEIGHT,
        };
      },
      body: { appendChild: () => undefined },
    });
    vi.stubGlobal('getComputedStyle', () => ({ lineHeight: '28px', paddingTop: '0px' }));
    return { frames, textarea, calls };
  }

  it('手機鍵盤開著：同一個畫面更新內連續輸入多次，只量一次', () => {
    const { frames, textarea, calls } = setupEnv({ pointerFine: false, keyboard: true });
    const scheduler = createRevealScheduler(textarea);
    for (let i = 0; i < 10; i += 1) scheduler.request('input');
    expect(frames).toHaveLength(1);
    frames[0]!();
    // 一個鏡像 div＋一個標記 span ＝ 一次量測。
    expect(calls.length).toBeLessThanOrEqual(2);
  });

  it('電腦（精細指標）：輸入、放開按鍵、點擊、視窗變動都不量，交給原生輸入框', () => {
    const { frames, textarea } = setupEnv({ pointerFine: true, keyboard: false });
    const scheduler = createRevealScheduler(textarea);
    scheduler.request('input');
    scheduler.request('select');
    scheduler.request('viewport');
    expect(frames).toHaveLength(0);
  });

  it('手機但鍵盤沒開：不量', () => {
    const { frames, textarea } = setupEnv({ pointerFine: false, keyboard: false });
    const scheduler = createRevealScheduler(textarea);
    scheduler.request('input');
    expect(frames).toHaveLength(0);
  });

  it('放開按鍵、點擊：選取沒變就不量', () => {
    const { frames, textarea, calls } = setupEnv({ pointerFine: false, keyboard: true });
    const scheduler = createRevealScheduler(textarea);
    scheduler.request('input');
    frames.shift()!();
    calls.length = 0;
    scheduler.request('select');
    expect(frames).toHaveLength(0);
    textarea.selectionStart = textarea.selectionEnd = 10;
    scheduler.request('select');
    expect(frames).toHaveLength(1);
  });

  it('貼上、插入符號等程式改字（force）：電腦上也要量', () => {
    const { frames, textarea } = setupEnv({ pointerFine: true, keyboard: false });
    const scheduler = createRevealScheduler(textarea);
    scheduler.request('force');
    expect(frames).toHaveLength(1);
  });
});

describe('WO-147 H3：iPhone 可視範圍通知', () => {
  it('寬高沒變（compact／landscape 相同）就視為相同，不讓整頁重畫', () => {
    expect(sameWritingChrome({ compact: true, landscape: false }, { compact: true, landscape: false })).toBe(true);
    expect(sameWritingChrome({ compact: true, landscape: false }, { compact: false, landscape: false })).toBe(false);
  });
});
