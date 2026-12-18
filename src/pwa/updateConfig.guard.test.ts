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
    expect(store).toMatch(/stash:\s*\(\{ inPlace \}\)\s*=>\s*stashActiveProject\(\{ recordManualSave: false, inPlace \}\)/);
    const stashCalls = store.match(/await snapshotManuscript\(committedState, committedProject[,)]/g) ?? [];
    expect(stashCalls).toHaveLength(1);
    expect(stashDraftBody).not.toMatch(/snapshotManuscript/);
  });

  it('WO-170：立刻暫存按鈕不結算書內匯入（留在原頁、10 秒內仍能復原）；更新流程要換版離開，才結算', () => {
    expect(store).toMatch(/keepPendingImport: options\.recordManualSave/);
  });

  it('WO-170：切到別的分頁（非 closing）的離頁暫存不結算書內匯入；真的離開才結算', () => {
    expect(store).toMatch(/keepPendingImport: !closing/);
  });

  it('WO-170：SampleProvider 的 dispatch 在改字的 commit-text 之後交給 settleBookImportOnEdit（一改正文就確認匯入）', () => {
    expect(store).toMatch(/settleBookImportOnEdit\(before, \{ getState: \(\) => stateRef\.current, dispatch: run/);
  });

  it('WO-170：編輯框在書內匯入復原期內每次改字就立刻送出（不等停筆），EditorPane 依復原期傳入', () => {
    const surface = read('../editor/useWritingSurface.ts');
    expect(surface).toMatch(/if \(commitAtOnceRef\.current\) gate\.flush\(\)/);
    expect(surface.match(/gate\.schedule\(\(\) => flush\(\)\)/g) ?? []).toHaveLength(1);
    expect(read('../screens/EditorPane.tsx')).toMatch(/commitAtOnce: state\.bookImportUndo\?\.projectId === projectId/);
  });

  it('WO-170：書內匯入 10 秒復原期內，外部檔案背景自動存檔直接略過', () => {
    expect(store).toMatch(/latest\.bookImportUndo\?\.projectId === projectId\) return 'skipped'/);
  });

  it('WO-171：只有更新流程明確要求 inPlace 才在原處寫；按鈕暫存與自動暫存都走背景', () => {
    expect(store).toMatch(/inPlace: options\.inPlace === true/);
    expect(store).toMatch(/stash: \(\{ inPlace \}\) => stashActiveProject\(\{ recordManualSave: false, inPlace \}\)/);
    expect(store).not.toMatch(/inPlace: !options\.recordManualSave/);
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
