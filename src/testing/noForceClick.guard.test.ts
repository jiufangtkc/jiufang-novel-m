import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * WO-157：新寫的畫面測試（用 Playwright 的測試）不准強制點擊或直接在頁面裡執行程式觸發。
 *
 * 掃描範圍：
 * - qa/ 底下所有 .mjs
 * - src/ 底下引用 loadPlaywright、playwright-env 或 'playwright' 的 *.test.ts（含 *.browser.test.ts）
 * 不掃：一般單元測試（它們的 dispatchEvent 是模擬事件）、scripts/ 截圖腳本、本檔自己。
 * 一律排除 node_modules、dist、test-results。
 *
 * 既有違規凍結在 noForceClick.allowlist.json：名單內的檔案次數只能少、不能多；
 * 不在名單內的檔案一律 0 次；名單內的檔案若已清到 0，要從名單移除。
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SELF = 'src/testing/noForceClick.guard.test.ts';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'test-results']);
const PLAYWRIGHT_USE = /loadPlaywright|playwright-env|['"]playwright['"]/;

/** 禁用寫法。force: true 會排除 fs 的 `{ recursive: true, force: true }`（那不是點擊）。 */
const RULES: Record<string, RegExp> = {
  'force: true': /(?<!recursive: true, )force:\s*true/g,
  'dispatchEvent(': /dispatchEvent\(/g,
  '.evaluate(': /\.evaluate\(/g,
  '.evaluateHandle(': /\.evaluateHandle\(/g,
  '$eval(': /(?<!\$)\$eval\(/g,
  '$$eval(': /\$\$eval\(/g,
};

type Counts = Record<string, number>;

function walk(dir: string, accept: (name: string) => boolean, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), accept, out);
    } else if (accept(entry.name)) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

function toRel(absPath: string): string {
  return relative(ROOT, absPath).split(sep).join('/');
}

function countViolations(text: string): Counts {
  const counts: Counts = {};
  for (const [name, pattern] of Object.entries(RULES)) {
    const hits = text.match(pattern)?.length ?? 0;
    if (hits > 0) counts[name] = hits;
  }
  return counts;
}

/** 蒐集要掃的檔，回傳 相對路徑 → 各禁用寫法次數（只含有違規的檔）。 */
function scan(): Record<string, Counts> {
  const files = [
    ...walk(join(ROOT, 'qa'), (name) => name.endsWith('.mjs')),
    ...walk(join(ROOT, 'src'), (name) => name.endsWith('.test.ts')),
  ].filter((file) => toRel(file) !== SELF);

  const result: Record<string, Counts> = {};
  for (const file of files) {
    const rel = toRel(file);
    const text = readFileSync(file, 'utf8');
    if (rel.startsWith('src/') && !PLAYWRIGHT_USE.test(text)) continue;
    const counts = countViolations(text);
    if (Object.keys(counts).length > 0) result[rel] = counts;
  }
  return result;
}

const allowlist = (
  JSON.parse(readFileSync(new URL('./noForceClick.allowlist.json', import.meta.url), 'utf8')) as {
    檔案: Record<string, Counts>;
  }
).檔案;

const HOW_TO_FIX =
  '畫面測試請改用真實點擊（locator.click()）；如果被別的東西擋住點不到，那就是要回報的問題，不要用強制點擊或直接觸發蓋過去。舊的違規另開單清。';

describe('WO-157 畫面測試不准強制點擊與直接觸發', () => {
  const found = scan();

  it('有掃到畫面測試檔（守衛本身沒有掃空）', () => {
    expect(Object.keys(found).length).toBeGreaterThan(0);
  });

  it('不在名單內的檔案一律 0 次', () => {
    const offenders = Object.entries(found)
      .filter(([rel]) => !(rel in allowlist))
      .map(([rel, counts]) => `${rel}：${JSON.stringify(counts)}`);
    expect(offenders, `這些檔案用了禁用寫法（不在舊名單內）。${HOW_TO_FIX}\n${offenders.join('\n')}`).toEqual([]);
  });

  it('名單內的檔案次數只能少、不能多', () => {
    const grown: string[] = [];
    for (const [rel, limits] of Object.entries(allowlist)) {
      const actual = found[rel] ?? {};
      for (const name of Object.keys({ ...limits, ...actual })) {
        const now = actual[name] ?? 0;
        const max = limits[name] ?? 0;
        if (now > max) grown.push(`${rel} 的「${name}」從上限 ${max} 變成 ${now}`);
      }
    }
    expect(grown, `舊名單內的檔案不能再增加禁用寫法。${HOW_TO_FIX}\n${grown.join('\n')}`).toEqual([]);
  });

  it('名單內的檔案若已清到 0 就要從名單移除；上限也要跟著降下來', () => {
    const stale: string[] = [];
    for (const [rel, limits] of Object.entries(allowlist)) {
      const actual = found[rel];
      if (!actual) {
        stale.push(`${rel} 已經沒有違規（或檔案不見了），請從 noForceClick.allowlist.json 移除這一筆`);
        continue;
      }
      for (const [name, max] of Object.entries(limits)) {
        const now = actual[name] ?? 0;
        if (now < max) stale.push(`${rel} 的「${name}」現在只剩 ${now} 次，請把名單上限從 ${max} 改成 ${now}（清到 0 就刪掉那一項）`);
      }
    }
    expect(stale, `名單要跟著變短：\n${stale.join('\n')}`).toEqual([]);
  });
});
