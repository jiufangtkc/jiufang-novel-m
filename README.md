# 九方小說編輯器M

可加到 iPhone 主畫面、離線也能用的網頁小說編輯器。

## 技術棧

- 語言：TypeScript
- 畫面框架：React 19
- 建置工具：Vite
- 測試：Vitest、Playwright
- 建議環境：Node.js 22

接手開發先讀：[docs/交接.md](docs/交接.md)、[AGENTS.md](AGENTS.md)、[docs/工單/README.md](docs/工單/README.md)、[docs/規格/產品規格.md](docs/規格/產品規格.md)。

- 能開啟與儲存跟桌面版相容的 `.db` 稿子檔。
- 能把文字檔（`.txt`）匯入成新稿子。
- 能把全文或自選章節匯出成 Word 或 TXT；資料集的卡片可匯出成 Word、網頁（Wiki）或 Excel。
- 稿子留在你自己的裝置與檔案裡，這個倉庫裡沒有任何真實書稿。

## 開檔與存檔實際怎麼運作

這幾點都是對照 `src/db/`、`src/screens/` 的程式寫的：

- **開啟稿子**：選一個 `.db` 檔。瀏覽器支援系統選檔視窗時走選檔視窗，之後可以直接寫回那個檔；不支援，或是 Windows 桌面瀏覽器，改走一般的檔案選取，這種方式拿不到原檔的寫入權限，**第一次儲存時會先問你存到哪裡**（見 `src/domain/openFileRoute.ts`）。開檔時會先驗證檔案是不是能用的稿子。
- **儲存、另存**：瀏覽器支援「寫回檔案」（電腦的 Chrome、Edge）、而且程式已經拿到寫入權限時，可以寫回原本開的那個檔，或另存新檔。寫入前會先讀一份備份；寫失敗時會嘗試把原檔還原，**還原不一定成功**，畫面會照實說稿子現在在哪裡。如果程式記得這個檔原本的樣子（指紋），寫回前發現檔案已被別處改過，會停下來提醒，不會直接蓋掉。
- **不支援寫回的瀏覽器**（例如 iPhone 的 Safari）：存檔會交給系統分享，沒有分享就改成下載一份 `.db`，要自己放回想放的地方。
- **匯入文字檔**：選 `.txt`，會先試 UTF-8、不行再試 Big5。可以依章名分章（有章名的才分），也可以整份匯成一章；先給你預覽，確認後才建立新稿子。

詳細的使用者說明與當時的決定紀錄在 [docs/](docs/)。其中有些句子是早期階段寫的，已不完全符合現況，以程式與上面這段為準。

## 在自己電腦上看

需要 Node.js 22.12 或以上（`.nvmrc` 寫的是 22，自動檢查也用它）。

```bash
npm ci
npm run dev
```

安裝請用 `npm ci`，它會照 `package-lock.json` 裝一模一樣的版本，不會改動鎖定檔。

## 檢查與測試

```bash
npm run typecheck   # 型別檢查
npm test            # 單元測試與瀏覽器測試
npm run build       # 建置正式檔案，產出在 dist
```

`npm test` 裡有幾支用 Chromium 瀏覽器跑的測試。第一次請先裝瀏覽器：

```bash
npx playwright install chromium
```

沒裝瀏覽器的話，那幾支會失敗或被略過，其餘測試不受影響。

### GitHub 上的「自動檢查」

每次有人開合併請求（PR），或有東西推到 `main`，GitHub 會自動跑一輪：`npm ci` 安裝、型別檢查、裝 Chromium、跑全部測試、建置。檢查名稱是「檢查（型別、測試、建置）」。這個流程只讀取程式碼，不部署、不寫回倉庫、不用任何密碼。

`qa/` 底下的手動腳本要先開預覽站才能跑，**不在**自動檢查裡，用法見 [qa/README.md](qa/README.md)。

### 升版號時

要改 `package.json`、`package-lock.json`、`src/data/whatsNew.ts` 三處。「版號是否一致」由 `src/testing/versionGuard.test.ts` 負責檢查，舊測試不必跟著改。

## Cloudflare Pages

接上這個 GitHub 倉庫之後，請這樣填。不需要任何密碼或金鑰。

| 項目 | 值 |
|---|---|
| 建置指令 | `npm run build` |
| 輸出資料夾 | `dist` |
| 正式分支 | `main` |
| Node.js | 22.12 或以上 |

其他分支的合併請求會各自產生預覽網址。正式網址預定是 `jiufang-novel-m.pages.dev`，要等九方在 Cloudflare 接上之後才算數。

## 字型

畫面使用芫荽（Iansui），來自 [ButTaiwan/iansui](https://github.com/ButTaiwan/iansui) 發行標籤 v1.020，依 SIL Open Font License 1.1 散布。授權全文在 [public/fonts/OFL.txt](public/fonts/OFL.txt)。這是字型自己的授權，不是這個 App 的授權條款。

## 不做的事

- 不做 AI。
- 不放任何真實書稿。倉庫裡的書只能是標成示範的假內容。

## 帳號、密碼與稿子

這個倉庫是公開的。不要把帳號、密碼、金鑰、作者的稿子或個人資料放進來。給人看的說明在 [docs/secrets-guard.md](docs/secrets-guard.md)。

## 授權

Copyright (c) 2026 九方思想貓

本程式以 GNU Affero General Public License 第 3 版或任何更新版本授權（SPDX：AGPL-3.0-or-later），全文見 [LICENSE](LICENSE)，著作權聲明見 [NOTICE](NOTICE)。

此變更之前已發布的版本，是以 MIT 授權釋出。
