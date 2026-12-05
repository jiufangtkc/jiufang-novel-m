/**
 * WO-157：版本號集中檢查（測試輔助，不是 App 執行用程式）。
 *
 * 為什麼有這支：以前每升一版，十幾個舊測試都要跟著改「目前版號」與「改版說明排第幾筆」。
 * 現在「目前版號是否一致」只在這裡（與 versionGuard.test.ts）檢查，舊測試改呼叫這裡的函式。
 * 升版時只需改 package.json、package-lock.json、src/data/whatsNew.ts 三處。
 *
 * 注意：只給測試檔匯入；src/ 其他非測試檔不得匯入本檔。
 */
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { APP_VERSION } from '../copy/aboutCopy';
import { RELEASE_NOTES, compareVersions, parseVersion, type ReleaseNote } from '../data/whatsNew';

interface PackageJsonShape {
  version: string;
}

interface PackageLockShape {
  version: string;
  packages: { '': { version: string } };
}

/** 讀倉庫根目錄的 JSON 檔（本檔位於 src/testing/，往上兩層就是倉庫根）。 */
function readRootJson<T>(fileName: string): T {
  return JSON.parse(readFileSync(new URL(`../../${fileName}`, import.meta.url), 'utf8')) as T;
}

/**
 * 斷言五處版號全部相等：
 * package.json 的 version、package-lock.json 最上層的 version、
 * package-lock.json 的 packages[""].version、APP_VERSION、改版說明最新一筆。
 */
export function expectVersionsConsistent(): void {
  const pkg = readRootJson<PackageJsonShape>('package.json');
  const lock = readRootJson<PackageLockShape>('package-lock.json');
  const latest = RELEASE_NOTES[0];
  expect(latest, '改版說明不可是空的').toBeDefined();

  expect(pkg.version, 'package.json 的 version 要是合法版號').toMatch(/^\d+\.\d+\.\d+$/);
  expect(lock.version, 'package-lock.json 最上層 version 要與 package.json 相同').toBe(pkg.version);
  expect(lock.packages[''].version, 'package-lock.json 的 packages[""].version 要與 package.json 相同').toBe(pkg.version);
  expect(APP_VERSION, 'APP_VERSION 要與 package.json 相同').toBe(pkg.version);
  expect(latest?.version, '改版說明最新一筆的版號要與 package.json 相同').toBe(pkg.version);
}

/** 以版號查改版說明那一筆；找不到就丟出清楚的錯誤，不再用「第幾筆」的位置索引。 */
export function releaseNote(version: string): ReleaseNote {
  const found = RELEASE_NOTES.find((note) => note.version === version);
  if (!found) {
    throw new Error(`改版說明裡找不到版號 ${version}（現有：${RELEASE_NOTES.map((n) => n.version).join('、')}）`);
  }
  return found;
}

/**
 * 斷言改版說明整體版號嚴格由新到舊遞減、沒有重複，
 * 且給定的版號（由新到舊）都在裡面，相對順序相同。
 */
export function expectReleaseNoteOrder(versionsNewestFirst: readonly string[]): void {
  const all = RELEASE_NOTES.map((note) => note.version);

  expect(new Set(all).size, '改版說明的版號不可重複').toBe(all.length);
  for (let i = 0; i < all.length; i += 1) {
    expect(parseVersion(all[i]!), `版號 ${all[i]} 格式不合法`).not.toBeNull();
    if (i > 0) {
      expect(compareVersions(all[i - 1]!, all[i]!), `改版說明要由新到舊：${all[i - 1]} 應大於 ${all[i]}`).toBe(1);
    }
  }

  let cursor = -1;
  for (const version of versionsNewestFirst) {
    const index = all.indexOf(version);
    expect(index, `改版說明裡找不到版號 ${version}`).toBeGreaterThanOrEqual(0);
    expect(index, `版號 ${version} 的相對順序不對`).toBeGreaterThan(cursor);
    cursor = index;
  }
}
