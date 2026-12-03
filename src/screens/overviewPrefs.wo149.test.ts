import { describe, expect, it } from 'vitest';
import {
  defaultOverviewPrefs,
  loadOverviewPrefs,
  overviewPrefsKey,
  parseOverviewPrefs,
  saveOverviewPrefs,
  toggleCollapsed,
} from './overviewPrefs';
import { navMemoryKey } from '../state/navMemory';
import { treeTabKey } from './treeTab';

function fakeStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('WO-149 俯瞰偏好', () => {
  it('獨立 key，與 navMemory、目錄分頁記憶分開', () => {
    expect(overviewPrefsKey('book1')).toBe('jiufang-novel-m.overview.v1:book1');
    expect(overviewPrefsKey('book1')).not.toBe(navMemoryKey('book1'));
    expect(overviewPrefsKey('book1')).not.toBe(treeTabKey('book1'));
  });

  it('寫了再讀回來一致', () => {
    const store = fakeStore();
    saveOverviewPrefs(store, 'b', { view: 'chapters', collapsed: ['v1'], anchor: 'c2' });
    expect(loadOverviewPrefs(store, 'b')).toEqual({ view: 'chapters', collapsed: ['v1'], anchor: 'c2' });
  });

  it('壞值、缺值、錯版本都回預設', () => {
    for (const raw of [null, '', 'not json', '[]', '"x"', '{"v":2,"view":"chapters"}', '{"view":"chapters"}']) {
      expect(parseOverviewPrefs(raw)).toEqual(defaultOverviewPrefs());
    }
  });

  it('欄位型別錯誤時只丟掉壞的那一項', () => {
    const raw = JSON.stringify({ v: 1, view: 'weird', collapsed: ['a', 3, null], anchor: 7 });
    expect(parseOverviewPrefs(raw)).toEqual({ view: 'full', collapsed: ['a'], anchor: null });
  });

  it('儲存空間丟錯或沒有時不影響使用', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(loadOverviewPrefs(broken, 'b')).toEqual(defaultOverviewPrefs());
    expect(() => saveOverviewPrefs(broken, 'b', defaultOverviewPrefs())).not.toThrow();
    expect(loadOverviewPrefs(null, 'b')).toEqual(defaultOverviewPrefs());
    expect(() => saveOverviewPrefs(undefined, 'b', defaultOverviewPrefs())).not.toThrow();
  });

  it('卷收合只動偏好，不碰目錄節點的 expanded', () => {
    const nodes = [{ id: 'v1', type: 'folder' as const, title: '卷', expanded: true, children: [] }];
    const next = toggleCollapsed(defaultOverviewPrefs(), 'v1');
    expect(next.collapsed).toEqual(['v1']);
    expect(nodes[0]!.expanded).toBe(true);
    expect(toggleCollapsed(next, 'v1').collapsed).toEqual([]);
  });
});
