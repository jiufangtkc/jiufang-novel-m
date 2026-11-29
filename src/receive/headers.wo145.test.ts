import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const headers = read('public/_headers');
const redirects = read('public/_redirects');
const viteConfig = read('vite.config.ts');
const receiveHtml = read('from-daily-write.html');

/** 去掉註解，只檢查實際程式。 */
function code(path: string): string {
  return read(path)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

/** 把 _headers 拆成「路徑 → 底下的行」。 */
function headerBlocks(text: string): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  let current: string | null = null;
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = line.trim();
      blocks.set(current, []);
    } else if (current) {
      blocks.get(current)!.push(line.trim());
    }
  }
  return blocks;
}

describe('WO-145 標頭與路徑例外', () => {
  const blocks = headerBlocks(headers);

  it('全站 /* 維持 COOP same-origin、COEP require-corp', () => {
    const all = blocks.get('/*')!;
    expect(all).toContain('Cross-Origin-Opener-Policy: same-origin');
    expect(all).toContain('Cross-Origin-Embedder-Policy: require-corp');
  });

  it('接收路徑三種寫法都把 COOP／COEP 拿掉', () => {
    for (const path of ['/from-daily-write', '/from-daily-write/', '/from-daily-write.html']) {
      const lines = blocks.get(path);
      expect(lines, path).toBeDefined();
      expect(lines).toContain('! Cross-Origin-Opener-Policy');
      expect(lines).toContain('! Cross-Origin-Embedder-Policy');
      expect(lines!.join('\n')).not.toMatch(/Cross-Origin-Opener-Policy: same-origin/);
    }
  });

  it('例外範圍只有接收路徑，不含寫作頁', () => {
    const exceptions = [...blocks.entries()].filter(([, lines]) =>
      lines.some((line) => line.startsWith('! Cross-Origin-Opener-Policy')),
    );
    expect(exceptions.map(([path]) => path).sort()).toEqual([
      '/from-daily-write',
      '/from-daily-write.html',
      '/from-daily-write/',
    ]);
  });

  it('_redirects：接收路徑指到薄頁，且在 /* 後備之前', () => {
    const lines = redirects.split('\n').filter((line) => line.trim() !== '');
    const receiveIndex = lines.findIndex((line) => line.startsWith('/from-daily-write '));
    const slashIndex = lines.findIndex((line) => line.startsWith('/from-daily-write/ '));
    const fallbackIndex = lines.findIndex((line) => line.startsWith('/*'));
    expect(receiveIndex).toBeGreaterThanOrEqual(0);
    expect(slashIndex).toBeGreaterThanOrEqual(0);
    expect(receiveIndex).toBeLessThan(fallbackIndex);
    expect(slashIndex).toBeLessThan(fallbackIndex);
    expect(lines[receiveIndex]).toContain('/from-daily-write.html');
    expect(lines[receiveIndex]).not.toContain('/index.html');
  });
});

describe('WO-145 vite.config.ts', () => {
  it('preview 鎖定 4173 並嚴格佔用', () => {
    const preview = viteConfig.slice(viteConfig.indexOf('preview: {'));
    expect(preview).toMatch(/port:\s*4173/);
    expect(preview).toMatch(/strictPort:\s*true/);
  });

  it('server／preview 不再有全站固定的 COOP／COEP 標頭', () => {
    expect(viteConfig).not.toMatch(/headers:\s*\{/);
  });

  it('中介層只在非接收路徑加 COOP／COEP，接收路徑改指到薄頁', () => {
    expect(viteConfig).toContain('/^\\/from-daily-write(?:\\.html|\\/)?$/');
    expect(viteConfig).toContain('/from-daily-write.html');
    const afterMatch = viteConfig.slice(viteConfig.indexOf('RECEIVE_PATH_PATTERN.test'));
    const returnIndex = afterMatch.indexOf('return;');
    const setIndex = afterMatch.indexOf("res.setHeader('Cross-Origin-Opener-Policy'");
    expect(returnIndex).toBeGreaterThan(-1);
    expect(returnIndex).toBeLessThan(setIndex);
  });

  it('PWA：接收路徑列入 navigateFallbackDenylist，薄頁不進預先快取', () => {
    expect(viteConfig).toMatch(/navigateFallbackDenylist:[^\n]*from-daily-write/);
    expect(viteConfig).toContain("globIgnores: ['from-daily-write.html']");
  });

  it('多頁入口含薄接收頁', () => {
    expect(viteConfig).toContain("'from-daily-write'");
    expect(existsSync(new URL('../../from-daily-write.html', import.meta.url))).toBe(true);
  });
});

describe('WO-145 薄接收頁不載入主 App', () => {
  it('入口只指向 src/receive/main.ts，沒有 React、registerSW、sql.js、wasm', () => {
    expect(receiveHtml).toContain('/src/receive/main.ts');
    expect(receiveHtml).not.toMatch(/main\.tsx|registerSW|sql\.js|wasm/);
    const all = [code('src/receive/main.ts'), code('src/receive/receiver.ts'), code('src/receive/inbox.ts')].join('\n');
    expect(all).not.toMatch(/from '(react|react-dom|virtual:pwa-register)/);
    expect(all).not.toMatch(/sql|wasm|SampleProvider|sampleStore/i);
  });

  it("所有 postMessage 都不用 '*'", () => {
    const all = [code('src/receive/main.ts'), code('src/receive/receiver.ts')].join('\n');
    expect(all).not.toMatch(/postMessage\([^)]*['"]\*['"]/);
    expect(all).not.toContain('JSON.stringify');
  });
});
