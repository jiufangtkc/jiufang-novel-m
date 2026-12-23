# 給 AI 助手的開工規則

這個倉庫是公開的。任何人都能在 GitHub 上讀到檔案，也包含過去的提交紀錄。

## 跨平台 AI 協作與開工規則

`CLAUDE.md` 與 `GEMINI.md` 皆只指向本檔，所有規則以 `AGENTS.md` 為準。

倉庫是跨平台接手的唯一依據。開工前先讀 [docs/交接.md](docs/交接.md)、本檔，以及 [docs/工單/README.md](docs/工單/README.md)。

語言規範：所有回覆、文件、介面文案、註解、提交與 PR 說明一律使用臺灣繁體中文與臺灣用詞，嚴禁簡體字。

工單與分支：一張工單只交給一個 AI，開獨立分支（如 `wo179-簡短說明`）。動工前先把該張工單狀態改成「進行中」並寫負責 AI。狀態只用 `未開始`、`進行中`、`待驗收`、`完成`。

PR 合併規則（2026-12-23 九方拍板）：任何 AI 都不可直接改 `main`。由毛芝琳（編輯器M專案負責人）開立的 PR，經獨立審查與自動化測試全數通過後可自行合併進 `main`。由 **Claude Duet** 開立的 PR 一律須由九方驗收後才可合併進 `main`。

每次合併進 `main` 後同步更新 `docs/交接.md`（並與決策與待辦總表保持一致）。

凡使用者有感的新功能或修正，上線前須同步升版號並補寫 `src/data/whatsNew.ts`。

## 帳號、密碼、金鑰

禁止把下列內容寫進程式碼、設定檔、測試、文件、註解、範例或提交訊息：

- 帳號、密碼
- API 金鑰、token、存取憑證
- 私鑰、憑證、服務帳號檔
- 任何能登入或呼叫付費服務的秘密

需要用到秘密時，只放在這些地方：

- 自己電腦的環境變數，或倉庫外的 `.env`（這個檔已被忽略，不會進 git）
- GitHub Secrets
- Cloudflare 的加密變數（Pages 或 Workers 的 Secret）。不要寫進 wrangler 設定檔，也不要提交 `.dev.vars`

給人看格式時，只改 `.env.example`，而且只放假值：留空，或寫「請自己填」。不要把真的金鑰寫進 `.env.example`。

掃描若發現可疑內容，報告只寫哪個檔案、哪一類。不要貼出秘密值，也不要寫進檔案。不要為了清掉秘密而改寫 git 歷史，除非作者明確要求。不要用 `--no-verify` 跳過檢查，除非作者明確要求。

`.gitleaks.toml` 的排除清單只給已經確認不是秘密的誤判。不要拿它放行真的金鑰。

## 稿子與個人資料

作者的小說正文、未發表稿、日記，以及姓名、電話、地址這類個人資料，都不要放進這個倉庫。倉庫裡的書只能是標成示範的假內容。

## 升版與測試規則

### 升版要改哪三處

升版號只改這三個檔，舊測試不必再動：

1. `package.json` 的 `version`
2. `package-lock.json` 最上面的 `version`，以及 `packages[""]` 裡的 `version`（兩處要一樣）
3. `src/data/whatsNew.ts`：在最前面加一筆新版的改版說明（版號要和上面相同）

負責檢查的是 `src/testing/versionGuard.test.ts`：它會確認 `package.json`、`package-lock.json`、`APP_VERSION`、最新一筆改版說明的版號全部一致。新寫的測試不要再寫死「目前版號」或「改版說明排第幾筆」，要比對時用 `src/testing/versionGuard.ts` 的 `expectVersionsConsistent()`、`releaseNote('0.17.0')`（以版號查）、`expectReleaseNoteOrder([...])`。

### 畫面測試不准強制點擊

新寫的畫面測試（用 Playwright 的測試與 `qa/` 腳本）不准用 `force: true`、`dispatchEvent(`、`.evaluate(` 這類強制點擊或直接觸發的寫法，請用真實點擊（`locator.click()`）；被擋住點不到，就是要回報的問題。舊的違規先記在 `src/testing/noForceClick.allowlist.json`，另開單清；名單只能變短、不能變長，`src/testing/noForceClick.guard.test.ts` 會檢查。
