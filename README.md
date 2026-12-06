# Claude Code Studio

**English** · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [Deutsch](README.de.md)

A desktop front-end for the local [Claude Code](https://claude.com/product/claude-code) CLI
that adds the one thing a terminal cannot do: **typeset LaTeX**.

It is not a reimplementation of the interface. Claude Code runs in a real pseudo-terminal, its
output is forwarded byte-for-byte to an embedded terminal emulator, and your keystrokes go
straight back. The banner, the prompt box, the spinner and the status line are all drawn by the
CLI itself, so what you see is the actual Claude Code TUI — not an imitation of it.

Alongside that, a panel reads the assistant's latest message from the transcript Claude Code
writes and renders its formulas with KaTeX.

---

## Requirements

- **Claude Code CLI**, installed and authenticated (`claude --version` should work).
- **Node.js 22+** — only to build the app, not to run a packaged build.

The app never touches your API key. Authentication stays entirely with the CLI.

## Getting started

```bash
npm install
npm run dev          # development, with hot reload
npm run build:win    # Windows installer -> release/
```

Prebuilt Windows installers and portable builds are attached to the
[Releases](https://github.com/daichengze35-design/latex_for_claude_code/releases) page.

> `npm run build` (and `dev`) only refresh `out/`. The installers in `release/` are a separate
> step — code changes do not reach them until `build:win` is run again, and a stale installer
> looks exactly like a broken fix.

Checks:

```bash
npm run typecheck        # main + preload, and renderer
npm test                 # unit tests (fast, no network)
npm run test:integration # drives the real CLI over a PTY — costs API usage
```

---

## Using it

The window opens straight into a Claude Code session. Everything works the way it does in a
terminal, because it *is* a terminal: arrow keys, tab completion, `Ctrl+C`, `Shift+Tab` to cycle
permission modes, `/` commands, `↑` for history, mouse selection and scrolling.

Alongside the terminal, a **formulas panel** typesets the mathematics from the latest assistant
reply. It shows *only* the formulas — the prose stays in the terminal, exactly as written, so
there is nothing to toggle and nothing to keep in sync. The panel appears on its own when a
reply contains formulas and takes no space at all when it does not.

Because a LaTeX renderer can only lay out *delimited* LaTeX, and models often write plain
Unicode maths instead (`∮_∂V E·dA`), the app appends a short system prompt asking the model to
use `$…$` / `$$…$$`. That is on by default and can be turned off in Settings; supplying your own
`--append-system-prompt` in the extra-arguments field disables it automatically, since the flag
replaces rather than accumulates.

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` / `Ctrl+R` | New session / restart session |
| `Ctrl+Shift+O` | Choose the working directory |
| `Ctrl+,` | Settings |
| `Ctrl+±`, `Ctrl+0` | Font size |
| `Ctrl+Shift+C` | Copy the selection |
| `Ctrl+C` | Copy if something is selected, otherwise interrupt the running turn |
| `Ctrl+V` / `X` / `A` | Paste / cut / select all |

The clipboard follows the convention terminal emulators use, because this *is* a terminal:
`Ctrl+C` has to stay available to the CLI as an interrupt, so plain `Ctrl+C` only copies when
there is a selection to copy. A menu accelerator is handled before the page ever sees the key,
so binding Copy to `Ctrl+C` in the menu would silently remove the ability to interrupt a running
agent. `Ctrl+Shift+C` always copies.

Settings cover the CLI path, working directory, extra CLI arguments (e.g. `--model opus`),
reasoning effort, theme, font and scrollback.

**Working directory.** When you have not chosen one, new sessions start in the application's own
directory — for the portable build, the folder the `.exe` sits in; for an installed build, its
install directory; under `npm run dev`, the project. `process.cwd()` is deliberately not used:
the portable target unpacks itself into a fresh temp directory on every launch, so sessions
would otherwise open in a different throwaway path each time and Claude Code would file its
transcripts somewhere you could never find them again. Pick a directory in Settings and it
always wins.

**Reasoning effort defaults to `max`**, passed as `--effort max` to every new session and
adjustable in Settings. This is deliberately a launch argument rather than an environment
variable: an inherited `CLAUDE_CODE_EFFORT_LEVEL` silently overrides whatever the session or
`/effort` chooses, which is why the app strips those variables from the CLI's environment
altogether. Higher effort means deeper reasoning and, often, noticeably longer waits.

---

## How it works

```
keystrokes ──IPC──▶ node-pty ──▶ claude CLI
xterm.js   ◀──IPC── raw PTY bytes
maths panel ◀── tail of ~/.claude/projects/<dir>/<uuid>.jsonl
```

**Why a pseudo-terminal rather than the CLI's structured output.** Claude Code can emit clean
JSON via `--output-format stream-json`, and that was the first approach tried here. But in that
mode it emits *no* interface at all — no banner, no prompt box, no status line — so the UI has
to be rebuilt by hand in React. That recreation can never keep up with the real thing. Because
the terminal gives the CLI what it expects, it draws its own UI and fidelity is automatic.
The structured interface is still the right choice for anything that needs to *read* a
conversation rather than display one.

**Why the maths panel reads the transcript.** A terminal emulator cannot lay out a formula, and
scraping the ANSI stream is lossy because the CLI redraws and reflows it. Claude Code already
writes a structured transcript of every session; reading it gives clean assistant text with the
LaTeX untouched. Nothing is written to it — it is the CLI's own storage, and it is the only
conversation store the app uses.

### The icon

The app icon is Claude Code's Clawd mascot, taken from the `clawd.svg` shipped with the Claude
Code VS Code extension and rendered by `scripts/make-icon.py`: transparent background, orange
body, black eyes.

That script parses the artwork rather than rasterising it. The SVG is a single path whose `d` is
a list of axis-aligned rectangles — pixel art on a grid — so drawing those rectangles directly
reproduces it exactly at any size, and needs no SVG renderer. The mascot's eyes are *gaps* in
that path rather than filled shapes, which would leave holes on a transparent background; the
script finds them by flood-filling the grid inwards from the border and paints anything enclosed
black.

Regenerate with `python scripts/make-icon.py` after editing the artwork. Note that Clawd is
Anthropic's trademark: fine for a personal build, but do not ship it as your own branding.

### Layout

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

## Gotchas worth knowing

These cost real debugging time and are not obvious from the code.

**A nested CLI silently stops writing its transcript.** If the app is launched from a shell that
is itself inside a Claude Code session, the child inherits session-identity variables
(`CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_SESSION_ID`, …), concludes it is a
sub-session, and turns transcript saving off — printing only a warning in its status line. The
terminal still looks perfect; only the maths panel goes blank. `TerminalSession.buildEnv()`
strips those markers. It deliberately **keeps `ANTHROPIC_*`**, which are credentials and provider
configuration and are required to run at all.

**Transcript directories appear on the first message, not at launch.** Spawning a CLI and
killing it proves nothing about whether saving works.

**The terminal's container must never have padding.** Two separate bugs come from it, and
neither looks like a layout problem. FitAddon measures the container, so padding makes it
over-count the columns and rows — pushing the last row and trailing columns outside the visible
area (the status line gets cut off at the bottom). Separately, xterm keeps a hidden textarea at
the cursor and focuses it on click, and the browser scrolls the nearest scrollable ancestor to
reveal it; a padded box is scrollable by exactly its own padding, so the whole terminal slides
one character sideways the moment you click into it. The inset therefore lives on
`.terminal-pane`, and `.terminal-host` is padding-free with a scroll reset as a backstop.

**Block artwork tears into stripes on the default renderer.** Claude Code draws its mascot from
block-element characters (`█ ▐ ▛ ▜ ▀ ▝`). xterm can draw those procedurally — that is what its
`customGlyphs` option is for — but the option only works on a canvas-backed renderer, and the
default is the DOM renderer, which goes through the font. Ordinary monospace fonts leave a sliver
of side bearing on those glyphs, so the art comes out divided into vertical stripes. The WebGL
addon is loaded for this; without WebGL the addon throws and the terminal falls back to the DOM
renderer, seams and all. Line height matters too: anything above `1.0` adds horizontal gaps
through the same artwork, and a real terminal has no extra leading anyway.

**IME composition needs re-anchoring.** xterm places in-progress composition — the pinyin you
are typing, before you pick a candidate — at the terminal's cursor cell. Claude Code paints its
own caret and parks the real cursor in the *last* cell of the screen, so the composing text ends
up in the bottom-right corner instead of the prompt box. A real terminal behaves the same way,
so this is not a bug in the app, but it is a poor experience and much worse for anyone typing
Chinese or Japanese. `lib/imeAnchor.ts` moves it to the input row.

Three things about that fix are worth knowing, because each cost a debugging round:

- **Move the textarea, not the composition view.** What the OS draws follows the *caret of the
  focused element*, which is xterm's hidden helper textarea — and xterm positions that textarea
  from the composition view's box, reading it immediately after setting it to the cursor. So
  moving the view alone changes nothing visible: every composition update re-anchors the
  textarea before the correction lands. Both elements have to move.
- **Measure the cell from the rendered screen, not the textarea.** `textarea.left / cursorX` is
  correct exactly once; after the first move it reads our own value back, so the column shrinks
  on every update and the IME creeps to the left edge. `.xterm-screen` geometry is immune to
  anything we do to the textarea.
- **Find the input row by its rules, not just its glyph.** Ordinary output can start with the
  same `>` — a quoted line, a diff — so a rules-framed row wins, with the lowest glyph row as a
  fallback. The intervention is skipped entirely when the cursor is already on the prompt row,
  since then xterm's own placement is inside the input box. That covers all three layouts the
  CLI draws an input box in: the startup screen, the session list and the conversation.

**node-pty needs no rebuild here.** It is a Node-API addon with per-platform prebuilds, so it is
ABI-stable across Node *and* Electron versions. Do not add `electron-rebuild` — it fails on
Windows with a winpty gyp error and is not needed.

**Native modules cannot load from inside an asar.** `electron-builder.yml` unpacks
`node_modules/node-pty` for this reason; without it the packaged app fails at the first spawn.

---

## Security

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- The renderer sees only a fixed API exposed through `contextBridge`; IPC channels come from a
  shared whitelist, so it can never name an arbitrary channel.
- A strict CSP with **no inline script** — the initial theme comes through the preload bridge and
  the window's background colour, which avoids weakening `script-src`.
- KaTeX runs with `trust: false`, so a formula cannot inject markup or URLs.
- Extra CLI arguments are passed as an argv array, never a shell string.
- External links open in the system browser; the window can never navigate away.

---

## Design decisions

Several approaches that look obvious on paper were tried or considered and rejected. What the
implementation does instead:

| Alternative | What this app does |
| --- | --- |
| node-pty + ANSI parsing | node-pty + forwarding, with `stream-json` explicitly rejected — see "How it works" |
| SQLite history database | Claude Code's own transcripts, read-only |
| Shiki for code highlighting | No highlighting — the terminal is forwarded verbatim |
| Chat-style UI | The real terminal, unmodified |
| Chinese UI | English UI |

Not implemented: auto-update (it needs a real publish target and code signing to mean anything).
The macOS and Linux packaging targets are configured but unbuilt and unverified — they need a
machine on that platform, and a signed macOS build needs an Apple certificate.

---

## Troubleshooting

**The app exits immediately with `Cannot read properties of undefined (reading 'isPackaged')`.**
Your environment sets `ELECTRON_RUN_AS_NODE=1`, which makes Electron behave as plain Node.
Unset it before launching:

```bash
unset ELECTRON_RUN_AS_NODE
npm run dev
```

**`npm install` fails to download Electron.** It fetches its binary from GitHub releases, which
is unreachable on some networks. `.npmrc` already points at a mirror; if that one is blocked too,
set `ELECTRON_MIRROR` to a reachable mirror.

**"Claude Code CLI not found".** Install it (`npm i -g @anthropic-ai/claude-code`) or point the
app at the binary in Settings. On Windows it resolves the native `claude.exe` rather than the
`claude.cmd` shim, so no shell is involved.

**The formulas panel stays empty.** It has nothing to show when the latest reply contains no
mathematics, and it also cannot read anything if the CLI is not writing its transcript — check
the CLI's status line for a transcript-saving warning;
if you see one, the session is being treated as nested. That is the environment issue described
above, and it also happens if your shell exports those variables itself.

---

## License

MIT
