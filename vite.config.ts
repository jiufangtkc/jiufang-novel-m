import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { VitePWA } from 'vite-plugin-pwa';

/** App 版本號碼的唯一來源是 package.json，建置時帶入（WO-108）。 */
const APP_VERSION: string = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

/**
 * WO-145：接收日日寫傳送的路徑鎖定為 /from-daily-write（含結尾斜線與實際靜態檔 .html）。
 * 只有這條路徑不送 COOP／COEP／CORP，opener 才不會斷、日日寫才能 postMessage；其餘（寫作頁）維持全站隔離。
 * 接收頁實際檔案是專案根目錄的 from-daily-write.html（Vite 多頁入口）。
 */
const RECEIVE_PATH_PATTERN = /^\/from-daily-write(?:\.html|\/)?$/;

function pathnameOf(url: string | undefined): string {
  const raw = url ?? '/';
  const cut = raw.search(/[?#]/);
  return cut === -1 ? raw : raw.slice(0, cut);
}

/**
 * 開發與預覽伺服器的標頭與接收路徑處理：
 * 1. 接收路徑改指到 from-daily-write.html（不然會被 SPA 後備回成帶全站 COOP 的 index.html）。
 * 2. 非接收路徑才加 COOP／COEP；CORP 給 sqlite wasm 用（COEP 需要子資源帶 CORP，否則 WebKit 會擋）。
 */
function crossOriginIsolationExceptReceivePath() {
  const middleware = (
    req: { url?: string },
    res: { setHeader: (name: string, value: string) => void },
    next: () => void,
  ) => {
    const pathname = pathnameOf(req.url);
    if (RECEIVE_PATH_PATTERN.test(pathname)) {
      const query = (req.url ?? '').slice(pathname.length);
      req.url = `/from-daily-write.html${query}`;
      next();
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    next();
  };
  return {
    name: 'cross-origin-isolation-except-receive-path',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

/**
 * WO-102：PWA manifest。預設（無選擇）＝森林綠；各主題的色碼見 src/layout/deviceTheme.ts。
 * 靜態 manifest 只能放一組，所以另外輸出青瓷、經典深藍兩份（只差兩個色碼），
 * 由頁面依目前主題切換 <link rel="manifest">。
 */
const baseManifest = {
        name: '九方小說編輯器M',
        short_name: '九方編輯器M',
        description: '可加到主畫面、可離線寫作的小說編輯器',
        lang: 'zh-Hant',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        // 靜態 manifest 只能放一組，無選擇的預設＝森林綠（WO-102）；各主題的色碼見 deviceTheme.ts
        background_color: '#121A16',
        theme_color: '#121A16',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      };

const THEME_MANIFEST_FILES = [
  { file: 'manifest-celadon.webmanifest', color: '#101D23' },
  { file: 'manifest-classic.webmanifest', color: '#252526' },
];

function themeManifests() {
  return {
    name: 'theme-manifests',
    generateBundle() {
      for (const { file, color } of THEME_MANIFEST_FILES) {
        this.emitFile({
          type: 'asset',
          fileName: file,
          source: JSON.stringify({ ...baseManifest, theme_color: color, background_color: color }),
        });
      }
    },
  };
}

export default defineConfig({
  // WO-147 M1：背景暫存用的 Web Worker 以模組格式打包（sqlite wasm 需要）。
  worker: { format: 'es' },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  plugins: [
    crossOriginIsolationExceptReceivePath(),
    react(),
    themeManifests(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.png', 'apple-touch-icon.png', 'fonts/OFL.txt', 'fonts/來源說明.txt'],
      manifest: baseManifest,
      workbox: {
        // 字型小塊也放進預先快取。否則第一次打開時，字型往往在服務程式接手之前就下載完，
        // 斷網後重新載入寫作畫面會退回系統字型。
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,txt,woff2,wasm}'],
        // WO-150 決-5：產品原始碼沒用到 sqlite Worker1 與 OPFS async proxy 兩個輔助檔，也用不到 1024 的大圖示，
        // 不放進預先快取（實際使用的 bookWriteWorker、sqlite3-*.wasm、192／512／maskable 圖示照舊）。
        globIgnores: [
          'from-daily-write.html',
          '**/sqlite3-worker1-*.js',
          '**/sqlite3-opfs-async-proxy-*.js',
          '**/icon-1024.png',
        ],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // WO-159：新版裝好後待命，不自己接手（不設 skipWaiting），避免開著的畫面被突然重新整理。
        // 使用者按「現在更新」時才由頁面送 SKIP_WAITING；沒按的話，下次冷啟動在畫面渲染前換版（src/pwa/coldStartSwap.ts）。
        // clientsClaim 只影響「第一次安裝後頁面立刻被接管」，與更新無關，所以保留。
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        navigateFallback: '/index.html',
        // WO-145：接收路徑不能被回成帶全站 COOP 的 index.html；接收頁也不進預先快取，一律走網路。
        navigateFallbackDenylist: [/^\/fonts\//, /^\/from-daily-write(?:\.html|\/)?(?:[?#].*)?$/],
        runtimeCaching: [
          {
            urlPattern: /\/fonts\/iansui\/.*\.woff2$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'iansui-woff2',
              expiration: {
                maxEntries: 400,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
  build: {
    rollupOptions: {
      // WO-145：薄接收頁是獨立入口，不載入主 App、sql.js 或 wasm。
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        'from-daily-write': fileURLToPath(new URL('./from-daily-write.html', import.meta.url)),
      },
    },
  },
  // COOP／COEP 由上面的中介層送出（接收路徑除外），不再寫成 server／preview 的全站固定標頭。
  // dev 維持預設 5173，不是日日寫對接網址。
  preview: {
    // WO-145：本機對接約定的位址就是 http://localhost:4173 與 http://127.0.0.1:4173。
    port: 4173,
    strictPort: true,
  },
});
