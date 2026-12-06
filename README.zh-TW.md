# Claude Code Studio

[English](README.md) · [简体中文](README.zh-CN.md) · **繁體中文** · [日本語](README.ja.md) · [Deutsch](README.de.md)

本機 [Claude Code](https://claude.com/product/claude-code) CLI 的桌面前端，補上終端機做不到的那一件事：**排版 LaTeX**。

這不是介面的重新實作。Claude Code 執行在真正的偽終端機中，其輸出以逐位元組的方式轉送到內嵌的終端機模擬器，你的按鍵則直接送回去。橫幅、提示框、載入動畫與狀態列全由 CLI 自己繪製，因此你看到的是真正的 Claude Code TUI，而不是它的模仿品。

與此同時，有一個面板會從 Claude Code 寫出的記錄檔讀取助理的最新訊息，並以 KaTeX 呈現其中的公式。

---

## 系統需求

- **Claude Code CLI**：已安裝並完成驗證（`claude --version` 應可執行）。
- **Node.js 22+**：僅用於建置應用程式，執行打包後的版本不需要。

應用程式從不接觸你的 API 金鑰。驗證完全由 CLI 負責。

## 開始使用

```bash
npm install
npm run dev          # development, with hot reload
npm run build:win    # Windows installer -> release/
```

預先建置的 Windows 安裝程式與免安裝版本附加在[版本發布](https://github.com/daichengze35-design/latex_for_claude_code/releases)頁面。

> `npm run build`（以及 `dev`）只會更新 `out/`。`release/` 裡的安裝程式是另一個步驟 —— 除非再次執行 `build:win`，程式碼變更不會進入安裝程式，而過期的安裝程式看起來就與修復沒有生效完全一樣。

檢查：

```bash
npm run typecheck        # main + preload, and renderer
npm test                 # unit tests (fast, no network)
npm run test:integration # drives the real CLI over a PTY — costs API usage
```

---

## 使用方式

視窗開啟後直接進入 Claude Code 工作階段。一切運作方式都與終端機相同，因為它*就是*終端機：方向鍵、Tab 補全、`Ctrl+C`、以 `Shift+Tab` 循環切換權限模式、`/` 指令、以 `↑` 取得歷史記錄、滑鼠選取與捲動。

終端機旁邊有一個**公式面板**，負責排版最新助理回覆中的數學內容。它*只*顯示公式 —— 文字敘述留在終端機中，保持原樣，因此沒有需要切換的東西，也沒有需要同步的東西。回覆含有公式時面板會自行出現，沒有公式時則完全不佔空間。

由於 LaTeX 渲染器只能排版*有定界符*的 LaTeX，而模型經常改寫成純 Unicode 數學（`∮_∂V E·dA`），應用程式會附加一段簡短的系統提示，要求模型使用 `$…$` / `$$…$$`。此功能預設開啟，可在設定中關閉；若在額外引數欄位自行提供 `--append-system-prompt`，它會自動停用，因為該旗標是取代而非累加。

| 快速鍵 | 動作 |
| --- | --- |
| `Ctrl+N` / `Ctrl+R` | 新增工作階段 / 重新啟動工作階段 |
| `Ctrl+Shift+O` | 選擇工作目錄 |
| `Ctrl+,` | 設定 |
| `Ctrl+±`, `Ctrl+0` | 字型大小 |
| `Ctrl+Shift+C` | 複製選取內容 |
| `Ctrl+C` | 有選取內容時複製，否則中斷執行中的回合 |
| `Ctrl+V` / `X` / `A` | 貼上 / 剪下 / 全選 |

剪貼簿遵循終端機模擬器的慣例，因為這*就是*終端機：`Ctrl+C` 必須保留給 CLI 作為中斷用途，因此單獨按 `Ctrl+C` 只會在有待複製的選取內容時才複製。選單快速鍵會在頁面收到按鍵之前就被處理，所以若在選單中把「複製」綁定到 `Ctrl+C`，就會在無聲無息中移除中斷執行中代理的能力。`Ctrl+Shift+C` 一律複製。

設定涵蓋 CLI 路徑、工作目錄、額外 CLI 引數（例如 `--model opus`）、推理強度、主題、字型與回捲緩衝。

**工作目錄。** 未選擇工作目錄時，新的工作階段會從應用程式自身的目錄開始 —— 免安裝版是 `.exe` 所在的資料夾；安裝版是其安裝目錄；在 `npm run dev` 下則是專案目錄。刻意不使用 `process.cwd()`：免安裝目標每次啟動都會把自己解壓到全新的暫存目錄，否則工作階段每次都會在不同的拋棄式路徑中開啟，而 Claude Code 會把記錄檔存放在你再也找不到的地方。在設定中選定目錄後，一律以該目錄為準。

**推理強度預設為 `max`**，以 `--effort max` 傳給每個新工作階段，並可在設定中調整。這刻意設計成啟動引數而非環境變數：繼承而來的 `CLAUDE_CODE_EFFORT_LEVEL` 會無聲地覆蓋工作階段或 `/effort` 所選的值，因此應用程式會從 CLI 的環境中完全移除這些變數。較高的推理強度意味著更深入的推理，而且通常等待時間會明顯變長。

---

## 運作方式

```
keystrokes ──IPC──▶ node-pty ──▶ claude CLI
xterm.js   ◀──IPC── raw PTY bytes
maths panel ◀── tail of ~/.claude/projects/<dir>/<uuid>.jsonl
```

**為何使用偽終端機，而不是 CLI 的結構化輸出。** Claude Code 可以透過 `--output-format stream-json` 輸出乾淨的 JSON，這也是這裡最初嘗試的做法。但在該模式下它*完全不*輸出介面 —— 沒有橫幅、沒有提示框、沒有狀態列 —— 因此 UI 必須用 React 手工重建。這樣的複製品永遠追不上真正的東西。由於終端機提供了 CLI 所預期的環境，它會自行繪製 UI，保真度自然達成。對於任何需要*讀取*對話而非顯示對話的用途，結構化介面仍然是正確的選擇。

**為何公式面板要讀取記錄檔。** 終端機模擬器無法排版公式，而從 ANSI 資料流中擷取內容是有損的，因為 CLI 會重繪並重排它。Claude Code 已經會為每個工作階段寫出結構化的記錄檔；讀取它就能取得乾淨的助理文字，且 LaTeX 原封不動。應用程式不會寫入其中任何內容 —— 那是 CLI 自己的儲存空間，也是應用程式唯一使用的對話儲存來源。

### 圖示

應用程式圖示是 Claude Code 的 Clawd 吉祥物，取自 Claude Code VS Code 擴充功能隨附的 `clawd.svg`，並由 `scripts/make-icon.py` 渲染：透明背景、橘色身體、黑色眼睛。

該指令碼解析圖稿，而不是將其點陣化。這個 SVG 是單一路徑，其 `d` 是一串軸對齊矩形 —— 網格上的像素藝術 —— 因此直接繪製這些矩形，就能在任何尺寸下精確重現，且不需要 SVG 渲染器。吉祥物的眼睛是該路徑中的*空隙*，而不是填滿的形狀（後者在透明背景上會留下破洞）；指令碼會從邊界向內對網格做泛洪填充來找出它們，並把被圍住的區域塗成黑色。

編輯圖稿後，以 `python scripts/make-icon.py` 重新產生。請注意 Clawd 是 Anthropic 的商標：個人建置無妨，但不要把它當作自己的品牌發布。

### 目錄結構

```
src/
  shared/     types + IPC channel whitelist, shared by all three processes
  main/
    terminal/ TerminalSession   spawns and owns one PTY
              TerminalManager   registry, lifecycle
              AssistantTextTail reads the CLI's transcript for the maths panel
    cliDetect, settings, menu, ipc, index
  preload/    the contextBridge surface — the only way out of the renderer
  renderer/   React: the terminal view, the maths panel, settings
```

---

## 值得注意的坑

這些問題都實際耗費了除錯時間，而且從程式碼中看不出來。

**巢狀的 CLI 會無聲地停止寫入記錄檔。** 如果應用程式是從本身位於 Claude Code 工作階段內的 shell 啟動，子行程會繼承工作階段身分變數（`CLAUDECODE`、`CLAUDE_CODE_CHILD_SESSION`、`CLAUDE_CODE_SESSION_ID`、…），判定自己是子工作階段，並關閉記錄檔儲存 —— 只在狀態列印出一則警告。終端機看起來仍然完美；只有公式面板會變成空白。`TerminalSession.buildEnv()` 會移除這些標記。它刻意**保留 `ANTHROPIC_*`**，這些是憑證與供應商設定，缺少它們根本無法執行。

**記錄檔目錄會在送出第一則訊息時出現，而不是在啟動時。** 啟動一個 CLI 再把它終止，完全無法證明儲存功能是否正常。

**終端機的容器絕對不能有 padding。** 兩個不同的錯誤都源自於此，而且兩者看起來都不像版面問題。FitAddon 會量測容器，因此 padding 會讓它多算欄數與列數 —— 把最後一列與尾端欄位推到可見區域之外（狀態列會在底部被截斷）。另外，xterm 會在游標處保留一個隱藏的 textarea，並在點擊時聚焦它，瀏覽器會捲動最近的可行捲動祖先元素來讓它顯示；有 padding 的盒子恰恰好可以捲動自身 padding 的距離，所以你一點進去，整個終端機就會橫向滑動一個字元。因此內縮放在 `.terminal-pane` 上，而 `.terminal-host` 沒有 padding，並以捲動重設作為最後防線。

**區塊圖形在預設渲染器下會裂成條紋。** Claude Code 用區塊元素字元（`█ ▐ ▛ ▜ ▀ ▝`）繪製吉祥物。xterm 可以用程序化方式繪製這些字元 —— 這正是其 `customGlyphs` 選項的用途 —— 但該選項只在 canvas 後端的渲染器上有效，而預設是 DOM 渲染器，會經由字型來繪製。一般等寬字型在這些字符上會留下少許側邊間距，於是圖形就變成一道道垂直條紋。WebGL 附加元件就是為此載入的；沒有 WebGL 時，附加元件會拋出錯誤，終端機退回 DOM 渲染器，接縫也就跟著出現。行高也有影響：任何高於 `1.0` 的值都會在同一張圖形上加入水平間隙，而真正的終端機本來就沒有額外行距。

**IME 組字需要重新定位。** xterm 會把進行中的組字 —— 你正在輸入、尚未選字的拼音 —— 放在終端機的游標格。Claude Code 會自行繪製游標，並把真正的游標停在螢幕的*最後*一格，因此組字文字會跑到右下角而不是提示框裡。真正的終端機行為也是如此，所以這不是應用程式的錯誤，但體驗很差，對任何輸入中文或日文的人更是糟糕。`lib/imeAnchor.ts` 會把它移到輸入列。

關於這個修正，有三件事值得知道，因為每一件都耗費了一輪除錯：

- **要移動的是 textarea，不是組字檢視。** 作業系統繪製的內容跟隨*聚焦元素的游標*，也就是 xterm 隱藏的輔助 textarea —— 而 xterm 是依據組字檢視的方框來定位該 textarea，並在把它設到游標位置後立刻讀取。因此只移動檢視不會有任何可見變化：每次組字更新都會在修正生效之前重新定位 textarea。兩個元素都必須移動。
- **要從實際繪製的螢幕量測格子，而不是從 textarea。** `textarea.left / cursorX` 只正確一次；第一次移動之後，它讀回的是我們自己寫入的值，於是每次更新欄位都會縮小，IME 便慢慢往左邊緣爬。`.xterm-screen` 的幾何不受我們對 textarea 所做的任何事影響。
- **要靠它的規則線找出輸入列，而不是只看它的字符。** 一般輸出也可能以相同的 `>` 開頭 —— 引用行、diff —— 因此優先採用有規則線框住的列，並以最下方的字符列作為備援。當游標已經在提示列上時，完全跳過這項介入，因為此時 xterm 自己的定位就在輸入框內。這涵蓋了 CLI 繪製輸入框的三種版面：啟動畫面、工作階段清單與對話。

**node-pty 在這裡不需要重新建置。** 它是 Node-API 附加元件，各平台都有預先建置版本，因此在 Node *與* Electron 版本之間 ABI 穩定。不要加入 `electron-rebuild` —— 它在 Windows 上會以 winpty gyp 錯誤失敗，而且並不需要。

**原生模組無法從 asar 內部載入。** 因此 `electron-builder.yml` 會把 `node_modules/node-pty` 解包出來；少了這一步，打包後的應用程式會在第一次 spawn 時失敗。

---

## 安全性

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- 渲染程序只能看到透過 `contextBridge` 暴露的固定 API；IPC 通道來自共享白名單，因此它永遠無法指定任意通道。
- 嚴格的 CSP，**不含行內指令碼** —— 初始主題經由 preload 橋接與視窗背景色傳遞，避免削弱 `script-src`。
- KaTeX 以 `trust: false` 執行，因此公式無法注入標記或 URL。
- 額外 CLI 引數以 argv 陣列傳遞，絕不作為 shell 字串。
- 外部連結會在系統瀏覽器中開啟；視窗永遠無法導覽離開。

---

## 設計決策

有幾種在紙上看起來理所當然的做法曾被嘗試或考慮，最後遭到否決。實作改採以下做法：

| 替代方案 | 本應用程式的做法 |
| --- | --- |
| node-pty + 解析 ANSI | node-pty + 轉送，並明確否決 `stream-json` —— 見〈運作方式〉 |
| SQLite 歷史資料庫 | Claude Code 自己的記錄檔，唯讀 |
| 以 Shiki 做語法突顯 | 不做語法突顯 —— 終端機內容逐字轉送 |
| 聊天式 UI | 真正的終端機，未經修改 |
| 中文介面 | 英文介面 |

未實作：自動更新（它需要真正的發布目標與程式碼簽章才有意義）。macOS 與 Linux 打包目標已設定但未建置、未驗證 —— 它們需要該平台上的機器，而簽章過的 macOS 建置需要 Apple 憑證。

---

## 疑難排解

**應用程式立即結束，並顯示 `Cannot read properties of undefined (reading 'isPackaged')`。** 你的環境設定了 `ELECTRON_RUN_AS_NODE=1`，使 Electron 表現得像純 Node。啟動前先取消設定：

```bash
unset ELECTRON_RUN_AS_NODE
npm run dev
```

**`npm install` 下載 Electron 失敗。** 它會從 GitHub releases 取得二進位檔，某些網路無法連上。`.npmrc` 已指向鏡像站；若該鏡像也被封鎖，請把 `ELECTRON_MIRROR` 設為可連線的鏡像。

**「找不到 Claude Code CLI」。** 請安裝它（`npm i -g @anthropic-ai/claude-code`），或在設定中把應用程式指向該二進位檔。在 Windows 上它會解析原生的 `claude.exe`，而不是 `claude.cmd` 包裝層，因此不涉及 shell。

**公式面板一直空白。** 最新回覆不含數學內容時，它沒有東西可顯示；若 CLI 沒有寫入記錄檔，它也讀不到任何東西 —— 請檢查 CLI 的狀態列是否有記錄檔儲存警告；若看到警告，表示該工作階段被當成巢狀工作階段。那就是上述的環境問題，如果你的 shell 自己匯出了那些變數，也會發生。

---

## 授權

MIT
