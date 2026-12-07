import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { expectVersionsConsistent, releaseNote } from '../testing/versionGuard';

/**
 * WO-159 設定守衛：讀原始碼確認「新版待命、不自己接手」的設定沒被改回去，
 * 以及「立刻暫存稿子」與更新提示流程用的是同一個共用暫存函式。
 */

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8');
/** 拿掉註解，避免說明文字裡提到舊設定名稱造成誤判。 */
const withoutComments = (source: string) => source.replace(/^\s*\/\/.*$/gm, '');

describe('WO-159 Service Worker 設定', () => {
  const viteConfig = withoutComments(read('../../vite.config.ts'));
  const mainSource = withoutComments(read('../main.tsx'));

  it("registerType 是 'prompt'，不是 autoUpdate", () => {
    expect(viteConfig).toMatch(/registerType:\s*'prompt'/);
    expect(viteConfig).not.toMatch(/autoUpdate/);
  });

  it('workbox 設定裡沒有 skipWaiting: true（新版不自己接手）', () => {
    expect(viteConfig).not.toMatch(/skipWaiting\s*:\s*true/);
  });

  it('其餘 workbox 設定保留：clientsClaim 與 cleanupOutdatedCaches', () => {
    expect(viteConfig).toMatch(/clientsClaim:\s*true/);
    expect(viteConfig).toMatch(/cleanupOutdatedCaches:\s*true/);
  });

  it('main.tsx 有 onNeedRefresh，沒有 autoUpdate 字樣', () => {
    expect(mainSource).toMatch(/onNeedRefresh/);
    expect(mainSource).not.toMatch(/autoUpdate/);
  });

  it('main.tsx 的 registerSW 有 onNeedReload（別的分頁換版時，這個分頁不自己重載）', () => {
    expect(mainSource).toMatch(/onNeedReload:/);
  });

  it('main.tsx 沒有在頁面事件裡呼叫換版', () => {
    expect(mainSource).not.toMatch(/visibilitychange|pageshow/);
  });
});

describe('WO-159 共用暫存函式', () => {
  const store = read('../state/sampleStore.tsx');

  it('stashDraft 與更新流程都呼叫 stashActiveProject，且 snapshotManuscript 只在共用函式裡呼叫一次', () => {
    const stashDraft = store.slice(store.indexOf('stashDraft: async () => {'));
    const stashDraftBody = stashDraft.slice(0, stashDraft.indexOf('renameBook:'));
    expect(stashDraftBody).toMatch(/stashActiveProject\(\{ recordManualSave: true \}\)/);
    expect(store).toMatch(/stash:\s*\(\)\s*=>\s*stashActiveProject\(\{ recordManualSave: false \}\)/);
    const stashCalls = store.match(/await snapshotManuscript\(committedState, committedProject\)/g) ?? [];
    expect(stashCalls).toHaveLength(1);
    expect(stashDraftBody).not.toMatch(/snapshotManuscript/);
  });

  it('按鈕那條成功仍跳「已暫存」、失敗仍用 STASH_FAIL', () => {
    expect(store).toMatch(/outcome === 'ok'\) dispatch\(\{ type: 'toast', message: '已暫存' \}\)/);
    expect(store).toMatch(/outcome === 'failed'\) dispatch\(\{ type: 'toast', message: STASH_FAIL \}\)/);
  });
});

describe('WO-159 版號與改版說明', () => {
  it('五處版號一致，0.20.2 有改版說明', () => {
    expectVersionsConsistent();
    expect(releaseNote('0.20.2').items).toEqual(['有新版本時，會先幫你把稿子暫存好，再讓你自己決定什麼時候更新']);
  });
});
