import { describe, expect, it } from 'vitest';
import {
  clampTreeWidth,
  loadTreeWidth,
  maxTreeWidth,
  saveTreeWidth,
  TREE_WIDTH_DEFAULT,
  TREE_WIDTH_STORAGE_KEY,
} from './treeSidebarWidth';
import { bodyCharAdvance } from './widePanels';

function memoryStore(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [[TREE_WIDTH_STORAGE_KEY, initial]]);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const room = { viewportWidth: 1440, rightPanelWidth: 0, scalePercent: 100, hasBody: true };

describe('WO-184 目錄寬度的儲存與讀取', () => {
  it('沒存過用預設 280', () => {
    expect(loadTreeWidth(memoryStore())).toBe(280);
  });

  it('存了之後讀得回來；寫回預設值即為恢復預設', () => {
    const store = memoryStore();
    saveTreeWidth(400, store);
    expect(loadTreeWidth(store)).toBe(400);
    saveTreeWidth(TREE_WIDTH_DEFAULT, store);
    expect(loadTreeWidth(store)).toBe(280);
  });

  it.each(['', 'abc', '-300', '300.5', '199', '481', '1e3'])('無效值「%s」用預設', (raw) => {
    expect(loadTreeWidth(memoryStore(raw))).toBe(280);
  });

  it('不能讀寫本機儲存時不丟錯', () => {
    const blocked = {
      getItem: (): string => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadTreeWidth(blocked)).toBe(280);
    expect(() => saveTreeWidth(300, blocked)).not.toThrow();
  });
});

describe('WO-184 最小、最大寬度與視窗收斂', () => {
  it('夾在 200 與最大值之間', () => {
    expect(clampTreeWidth(50, 480)).toBe(200);
    expect(clampTreeWidth(900, 480)).toBe(480);
    expect(clampTreeWidth(320, 480)).toBe(320);
  });

  it('常見電腦寬度可拉到 480', () => {
    expect(maxTreeWidth({ ...room, viewportWidth: 1280 })).toBe(480);
    expect(maxTreeWidth({ ...room, rightPanelWidth: 280 })).toBe(480);
  });

  it('視窗變窄、右欄打開時，最大值縮小，正文仍有 20 字加內距', () => {
    for (const input of [
      { ...room, viewportWidth: 1100, rightPanelWidth: 280 },
      { ...room, viewportWidth: 1180, scalePercent: 200 },
      { ...room, viewportWidth: 1280, rightPanelWidth: 360 },
    ]) {
      const max = maxTreeWidth(input);
      const body = input.viewportWidth - 72 - input.rightPanelWidth - max;
      expect(max).toBeLessThan(480);
      expect(body).toBeGreaterThanOrEqual(20 * bodyCharAdvance(input.scalePercent) + 64);
    }
  });

  it('再窄也不低於 200，目錄不會因此消失', () => {
    expect(maxTreeWidth({ ...room, viewportWidth: 1024, rightPanelWidth: 360, scalePercent: 200 })).toBe(200);
  });

  it('收窄只影響顯示，偏好不變，放寬後恢復', () => {
    const store = memoryStore('480');
    const preferred = loadTreeWidth(store);
    expect(clampTreeWidth(preferred, maxTreeWidth({ ...room, viewportWidth: 1100, rightPanelWidth: 280 }))).toBeLessThan(480);
    expect(loadTreeWidth(store)).toBe(480);
    expect(clampTreeWidth(preferred, maxTreeWidth(room))).toBe(480);
  });
});
