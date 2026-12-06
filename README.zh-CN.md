# Claude Code Studio

[English](README.md) · **简体中文** · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [Deutsch](README.de.md)

本地 [Claude Code](https://claude.com/product/claude-code) CLI 的桌面前端，
补上终端唯一无法做到的事：**排版 LaTeX**。

它不是对界面的重新实现。Claude Code 运行在真实的伪终端中，其输出按字节原样转发给内嵌的
终端模拟器，你的按键直接回传给 CLI。横幅、输入框、加载指示器和状态行全部由 CLI 自身绘制，
因此你看到的是真正的 Claude Code TUI，而不是它的模仿。

除此之外，一个面板从 Claude Code 写出的记录文件中读取助手的最新消息，并用 KaTeX 渲染其中的公式。

---

## 环境要求

- **Claude Code CLI**，已安装并完成认证（`claude --version` 应当可用）。
- **Node.js 22+** —— 仅用于构建应用，运行打包后的构建不需要。

应用不会接触你的 API 密钥。认证完全留在 CLI 中。

## 快速开始

```bash
npm install
npm run dev          # development, with hot reload
npm run build:win    # Windows installer -> release/
```

预构建的 Windows 安装包和便携版构建附在
[Releases](https://github.com/daichengze35-design/latex_for_claude_code/releases) 页面。

> `npm run build`（以及 `dev`）只会刷新 `out/`。`release/` 中的安装包是独立的
> 一步 —— 在再次运行 `build:win` 之前，代码改动不会进入其中，而一个过期的安装包
> 看起来和修复失效一模一样。

检查：

```bash
npm run typecheck        # main + preload, and renderer
npm test                 # unit tests (fast, no network)
npm run test:integration # drives the real CLI over a PTY — costs API usage
```

---

## 使用方法

窗口打开后直接进入一个 Claude Code 会话。一切行为与终端中相同，因为它*就是*一个终端：
方向键、Tab 补全、`Ctrl+C`、用 `Shift+Tab` 循环切换权限模式、`/` 命令、`↑` 调出历史、
鼠标选择与滚动。

终端旁边有一个**公式面板**，对助手最新回复中的数学内容进行排版。它*只*显示公式 ——
正文留在终端中，保持原样，因此没有需要切换的东西，也没有需要保持同步的东西。
回复中含公式时，面板自动出现；不含公式时不占用任何空间。

由于 LaTeX 渲染器只能排版*带定界符*的 LaTeX，而模型经常改写成纯 Unicode 数学
（`∮_∂V E·dA`），应用会追加一段简短的系统提示，要求模型使用 `$…$` / `$$…$$`。
该功能默认开启，可在设置中关闭；在额外参数栏中提供你自己的 `--append-system-prompt`
会自动禁用它，因为该标志是替换而不是累加。

| 快捷键 | 操作 |
| --- | --- |
| `Ctrl+N` / `Ctrl+R` | 新建会话 / 重启会话 |
| `Ctrl+Shift+O` | 选择工作目录 |
| `Ctrl+,` | 设置 |
| `Ctrl+±`, `Ctrl+0` | 字体大小 |
| `Ctrl+Shift+C` | 复制选区 |
| `Ctrl+C` | 有选区时复制，否则中断正在运行的回合 |
| `Ctrl+V` / `X` / `A` | 粘贴 / 剪切 / 全选 |

剪贴板遵循终端模拟器的惯例，因为这*就是*一个终端：`Ctrl+C` 必须保留给 CLI 作为中断信号，
因此单独的 `Ctrl+C` 只在存在可复制选区时才复制。菜单快捷键在页面收到按键之前就被处理，
所以把菜单中的“复制”绑定到 `Ctrl+C` 会悄悄去掉中断正在运行的智能体的能力。`Ctrl+Shift+C`
始终复制。

设置涵盖 CLI 路径、工作目录、额外 CLI 参数（例如 `--model opus`）、推理强度、主题、
字体和回滚缓冲区。

**工作目录。** 未选择工作目录时，新会话从应用自身的目录启动 —— 便携版是 `.exe` 所在的
文件夹；安装版是其安装目录；在 `npm run dev` 下是项目目录。此处刻意不使用
`process.cwd()`：便携版目标在每次启动时都会自解压到一个新的临时目录，否则会话每次都会
打开在不同的临时路径中，Claude Code 会把它的记录文件存放在你再也找不到的地方。在设置中
选择一个目录后，它始终优先。

**推理强度默认为 `max`**，以 `--effort max` 传给每个新会话，可在设置中调整。这里刻意
使用启动参数而不是环境变量：继承来的 `CLAUDE_CODE_EFFORT_LEVEL` 会悄悄覆盖会话或
`/effort` 的选择，因此应用会从 CLI 的环境中完全剥离这些变量。更高的强度意味着更深的
推理，以及通常明显更长的等待。

---

## 工作原理

```
keystrokes ──IPC──▶ node-pty ──▶ claude CLI
xterm.js   ◀──IPC── raw PTY bytes
maths panel ◀── tail of ~/.claude/projects/<dir>/<uuid>.jsonl
```

**为什么用伪终端，而不是 CLI 的结构化输出。** Claude Code 可以通过
`--output-format stream-json` 输出干净的 JSON，这也是这里最先尝试的方案。但在该模式下，
它完全不输出界面 —— 没有横幅、没有输入框、没有状态行 —— 因此 UI 只能在 React 中手工
重建。这种重建永远跟不上真实界面。由于终端给了 CLI 它期望的环境，CLI 自己绘制 UI，
保真度自动成立。对于任何需要*读取*对话而不是显示对话的场景，结构化接口仍然是正确的选择。

**为什么公式面板读取记录文件。** 终端模拟器无法排版公式，而从 ANSI 流中抓取信息是有损的，
因为 CLI 会重绘并重排它。Claude Code 本身会为每个会话写出结构化的记录文件；读取它可以
得到干净的助手文本，LaTeX 原封不动。应用不会向其中写入任何内容 —— 它是 CLI 自己的存储，
也是应用唯一使用的对话存储。

### 图标

应用图标是 Claude Code 的 Clawd 吉祥物，取自 Claude Code VS Code 扩展附带的 `clawd.svg`，
由 `scripts/make-icon.py` 渲染：透明背景、橙色身体、黑色眼睛。

该脚本解析图形而不是将其栅格化。这个 SVG 是单条路径，其 `d` 是一组轴对齐矩形 ——
网格上的像素画 —— 因此直接绘制这些矩形可以在任意尺寸下精确重现它，且不需要 SVG 渲染器。
吉祥物的眼睛是路径中的*空隙*而不是填充形状，后者会在透明背景上留下空洞；脚本从边界
向内对网格做泛洪填充来找到它们，并把所有被围住的部分涂成黑色。

修改图形后，用 `python scripts/make-icon.py` 重新生成。注意 Clawd 是 Anthropic 的商标：
用于个人构建没有问题，但不要把它作为你自己的品牌发布。

### 布局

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

这些坑耗费了真实的调试时间，而且从代码中看不出来。

**嵌套的 CLI 会悄悄停止写记录文件。** 如果应用是从本身位于 Claude Code 会话中的 shell
启动的，子进程会继承会话身份变量（`CLAUDECODE`、`CLAUDE_CODE_CHILD_SESSION`、
`CLAUDE_CODE_SESSION_ID`、…），从而认定自己是子会话，并关闭记录文件保存 —— 只在状态行
打印一条警告。终端看起来依然完美，只有公式面板变为空白。`TerminalSession.buildEnv()`
会剥离这些标记。它刻意**保留 `ANTHROPIC_*`**，这些是凭据和提供方配置，是运行所必需的。

**记录文件目录在第一条消息时出现，而不是在启动时。** 启动一个 CLI 再把它杀掉，并不能
证明保存是否有效。

**终端的容器绝不能有 padding。** 由此产生了两个独立的 bug，而它们看起来都不像布局问题。
FitAddon 测量容器，padding 会让它多算列数和行数 —— 把最后一行和末尾的列推到可见区域之外
（状态行在底部被截断）。另外，xterm 会在光标处保留一个隐藏的 textarea，并在点击时聚焦它，
浏览器会滚动最近的可滚动祖先以显示它；带 padding 的盒子可滚动的距离恰好等于它自己的
padding，因此你一点击进去，整个终端就会横向滑动一个字符。所以内边距放在 `.terminal-pane`
上，而 `.terminal-host` 无 padding，并用滚动重置作为兜底。

**在默认渲染器下，块状图形会撕裂成条纹。** Claude Code 用块元素字符
（`█ ▐ ▛ ▜ ▀ ▝`）绘制它的吉祥物。xterm 可以程序化地绘制这些字符 —— 这正是其
`customGlyphs` 选项的用途 —— 但该选项只在 canvas 后端的渲染器上有效，而默认是 DOM
渲染器，会走字体。普通等宽字体在这些字形上会留下一点侧边距，导致图形被分割成竖直条纹。
为此加载了 WebGL 插件；没有 WebGL 时，插件会抛错，终端回退到 DOM 渲染器，接缝依旧。
行高同样重要：任何高于 `1.0` 的值都会让同一图形出现水平间隙，而真实终端本来就没有
额外的行间距。

**IME 组词需要重新锚定。** xterm 把进行中的组词 —— 你正在输入的拼音，在选定候选词之前
—— 放在终端的光标单元格。Claude Code 绘制自己的插入符，并把真实光标停在屏幕的
*最后*一个单元格，于是组词文本落在右下角而不是输入框。真实终端的行为也是如此，所以这
不是应用的 bug，但体验很差，对输入中文或日文的人尤为糟糕。`lib/imeAnchor.ts` 把它移动到
输入行。

关于这个修复，有三点值得知道，因为每一点都花费了一轮调试：

- **移动 textarea，而不是组词视图。** 操作系统绘制的内容跟随*聚焦元素的插入符*，也就是
  xterm 的隐藏辅助 textarea —— 而 xterm 根据组词视图的盒子来定位该 textarea，在把它设为
  光标位置之后立即读取。因此只移动视图不会带来任何可见变化：每次组词更新都会在修正生效
  之前重新锚定 textarea。两个元素都必须移动。
- **从渲染后的屏幕测量单元格，而不是从 textarea 测量。** `textarea.left / cursorX` 只在
  第一次正确；第一次移动之后，它读回的是我们自己的值，于是列宽每次更新都会缩小，输入法
  逐渐漂向左边缘。`.xterm-screen` 的几何不受我们对 textarea 所做任何操作的影响。
- **根据横线边框来定位输入行，而不只是根据字形。** 普通输出也可能以同样的 `>` 开头 ——
  引用行、diff —— 因此优先选择由横线框住的行，以字形位置最低的行作为兜底。当光标已经在
  提示行上时完全跳过干预，因为此时 xterm 自己的定位就在输入框内。这覆盖了 CLI 绘制输入框
  的全部三种布局：启动界面、会话列表和对话。

**这里 node-pty 不需要重新编译。** 它是一个 Node-API 插件，带有各平台的预构建，因此在
Node *和* Electron 各版本之间 ABI 稳定。不要添加 `electron-rebuild` —— 它在 Windows 上
会因 winpty 的 gyp 错误失败，而且并不需要。

**原生模块无法从 asar 内部加载。** 因此 `electron-builder.yml` 解包
`node_modules/node-pty`；没有它，打包后的应用会在第一次 spawn 时失败。

---

## 安全

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`。
- 渲染进程只能看到通过 `contextBridge` 暴露的固定 API；IPC 通道来自共享白名单，因此它
  永远无法指定任意通道。
- 严格的 CSP，且**禁止内联脚本** —— 初始主题通过 preload 桥接和窗口背景色传入，从而
  避免削弱 `script-src`。
- KaTeX 以 `trust: false` 运行，因此公式无法注入标记或 URL。
- 额外 CLI 参数以 argv 数组传递，绝不使用 shell 字符串。
- 外部链接在系统浏览器中打开；窗口永远无法导航离开。

---

## 设计决策

有若干在纸面上看起来显而易见的方案经过尝试或考虑后被否决。实现实际采用的做法如下：

| 备选方案 | 本应用的做法 |
| --- | --- |
| node-pty + ANSI 解析 | node-pty + 转发，明确否决 `stream-json` —— 见“工作原理” |
| SQLite 历史数据库 | Claude Code 自身的记录文件，只读 |
| Shiki 代码高亮 | 不做高亮 —— 终端内容原样转发 |
| 聊天式 UI | 真实终端，不做修改 |
| 中文 UI | 英文 UI |

未实现：自动更新（它需要真实的发布目标和代码签名才有意义）。macOS 和 Linux 打包目标
已配置，但未构建、未验证 —— 它们需要对应平台的机器，而签名的 macOS 构建需要 Apple 证书。

---

## 故障排查

**应用立即退出，报错 `Cannot read properties of undefined (reading 'isPackaged')`。**
你的环境设置了 `ELECTRON_RUN_AS_NODE=1`，这会让 Electron 表现得像普通 Node。启动前
取消它：

```bash
unset ELECTRON_RUN_AS_NODE
npm run dev
```

**`npm install` 无法下载 Electron。** 它从 GitHub releases 获取二进制文件，这在某些
网络上不可达。`.npmrc` 已指向一个镜像；如果那个镜像也被屏蔽，把 `ELECTRON_MIRROR`
设为可达的镜像。

**“Claude Code CLI not found”。** 安装它（`npm i -g @anthropic-ai/claude-code`），
或在设置中把应用指向该二进制文件。在 Windows 上，它会解析原生 `claude.exe` 而不是
`claude.cmd` shim，因此不涉及 shell。

**公式面板一直为空。** 当最新回复不含数学内容时，它没有可显示的东西；如果 CLI 没有写
记录文件，它也读不到任何内容 —— 检查 CLI 状态行是否有记录文件保存警告；如果看到警告，
说明会话被当成了嵌套会话。这就是上面描述的环境问题，如果你的 shell 自身导出了那些变量，
也会发生。

---

## 许可证

MIT
