/**
 * Domain model shared by main, preload and renderer.
 *
 * The app is a front-end for the real Claude Code terminal UI: the CLI runs in
 * a pseudo-terminal, we forward its bytes verbatim to xterm.js, and forward the
 * user's keystrokes back. Nothing about the interface is reconstructed here —
 * the banner, the prompt box and the status line all come from the CLI itself.
 *
 * The one thing a terminal cannot do is typeset maths, so alongside the
 * terminal we surface the latest assistant message as text for KaTeX to render.
 */

/* ---------------------------------------------------------------- terminal */

export type TerminalStatus = 'running' | 'exited'

export interface TerminalInfo {
  id: string
  cwd: string
  cols: number
  rows: number
  status: TerminalStatus
  startedAt: number
  exitCode?: number | null
  /** The CLI executable actually used. */
  cliPath: string
}

export interface CreateTerminalOptions {
  cwd?: string
  cols?: number
  rows?: number
  /** Extra CLI arguments, split on whitespace. */
  args?: string[]
}

/**
 * Pushed main -> renderer. `data` carries raw PTY bytes, escape sequences and
 * all — the renderer's terminal emulator is what interprets them.
 */
export type TerminalEvent =
  | { kind: 'data'; data: string }
  | { kind: 'exit'; exitCode: number | null }
  | { kind: 'spawned'; info: TerminalInfo }

/**
 * One turn of the conversation, as recorded in the CLI's transcript.
 *
 * Only the prose is kept. Tool calls, tool results and thinking blocks are
 * recorded just as separately and are deliberately not part of a turn, and so
 * is the commentary a model writes while it works — "let me look at that file",
 * "now let me check this". A turn that ran tools reports what it ended up
 * saying about the prompt that opened it; everything it narrated along the way
 * stays in the terminal, which shows the record whole.
 */
export interface ConversationTurn {
  role: 'user' | 'assistant'
  /** Raw text, still containing $…$ and $$…$$ delimiters. */
  text: string
  /** Epoch ms the turn's first record was written. */
  at: number
}

/** Pushed main -> renderer: the whole conversation, for typesetting. */
export interface LatexUpdate {
  /** Every turn of the current session, oldest first. */
  turns: ConversationTurn[]
  /** True while the last turn is still being appended to. */
  streaming: boolean
}

/* ---------------------------------------------------------------- settings */

/**
 * Reasoning effort levels the CLI accepts (`--effort`). An empty string means
 * "pass nothing and let the CLI decide".
 */
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | ''

export const EFFORT_LEVELS: Exclude<EffortLevel, ''>[] = ['low', 'medium', 'high', 'xhigh', 'max']

export interface Settings {
  /** Empty means auto-detect. */
  cliPath: string
  /** Working directory a new terminal starts in. Empty means the home dir. */
  defaultCwd: string
  /** Extra arguments passed to the CLI, e.g. "--model opus". */
  extraArgs: string
  theme: 'light' | 'dark' | 'system'
  fontSize: number
  fontFamily: string
  scrollback: number
  /**
   * Ask the model to write mathematics as LaTeX.
   *
   * KaTeX can only typeset delimited LaTeX. Left to itself a model often
   * writes plain Unicode maths instead (`∮_∂V E·dA`), which nothing can lay
   * out — so the panel would have nothing to render. This appends a system
   * prompt to the CLI asking for `$…$` / `$$…$$` delimiters.
   */
  latexPrompt: boolean
  /** Whether the maths panel starts open. */
  showLatexPanel: boolean
  /**
   * Width of the maths panel in pixels, or 0 to let it take its default share
   * of the window. Set by dragging the panel's edge, which is the only way to
   * change it — so it is not offered in the settings sheet.
   */
  mathPanelWidth: number
  /**
   * Reasoning effort new sessions start at, passed as `--effort`.
   *
   * This is the right lever for a persistent default: an inherited
   * `CLAUDE_CODE_EFFORT_LEVEL` is stripped from the child environment precisely
   * because it silently overrides whatever `/effort` or this setting chooses.
   */
  defaultEffort: EffortLevel
}

export const DEFAULT_SETTINGS: Settings = {
  cliPath: '',
  defaultCwd: '',
  extraArgs: '',
  theme: 'dark',
  fontSize: 14,
  fontFamily: 'Cascadia Mono, Consolas, Menlo, monospace',
  scrollback: 5000,
  latexPrompt: true,
  showLatexPanel: false,
  mathPanelWidth: 0,
  defaultEffort: 'max',
}

/**
 * Appended when `latexPrompt` is on. Kept short — it rides every request — and
 * deliberately pure ASCII: it travels as part of a Windows process command
 * line, and there is no reason to expose it to that encoding path when the
 * instruction reads just as well without the symbols it is asking about.
 */
export const LATEX_SYSTEM_PROMPT =
  'Write all mathematics as LaTeX delimited with $...$ for inline and $$...$$ for display. ' +
  'Do not write bare Unicode maths symbols or unescaped _ subscripts outside of LaTeX markup.'

/* ------------------------------------------------------------------- misc */

export interface CliDetection {
  available: boolean
  path?: string
  version?: string
  searched: string[]
  error?: string
}

/* ---------------------------------------------------------------- api shape */

export interface StudioApi {
  cli: {
    detect(): Promise<CliDetection>
    browse(): Promise<string | null>
    /** Native directory picker, for choosing a working directory. */
    browseDir(): Promise<string | null>
  }
  terminal: {
    create(opts: CreateTerminalOptions): Promise<TerminalInfo>
    write(id: string, data: string): Promise<void>
    resize(id: string, cols: number, rows: number): Promise<void>
    kill(id: string): Promise<void>
    list(): Promise<TerminalInfo[]>
    /**
     * Re-reads the session's whole transcript and pushes it again.
     *
     * The tail reader is incremental, so it only ever holds what has arrived
     * since it started. Opening the panel asks for everything on disk.
     */
    reloadLatex(id: string): Promise<void>
    /**
     * Reports the conversation the terminal is showing, as the CLI titles its
     * own window.
     *
     * The title carries the conversation's name, and it is the only signal that
     * survives a conversation being opened: the transcript written for it holds
     * nothing but its name until the next turn, so what is on screen cannot be
     * read off the disk the way an ordinary session can.
     */
    setTitle(id: string, title: string): Promise<void>
  }
  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
  }
  system: {
    openExternal(url: string): Promise<void>
    /** Writes to the OS clipboard. Done in main so it works from file://. */
    copyText(text: string): Promise<void>
    /** Resolved synchronously at preload time so the first paint has the right theme. */
    initialTheme(): 'light' | 'dark'
  }
  events: {
    onTerminal(cb: (envelope: { id: string; event: TerminalEvent }) => void): () => void
    /**
     * Enveloped with the terminal it came from. More than one session can be
     * alive at once, and a reply arriving from a session the window has moved
     * on from must not replace the conversation already on screen.
     */
    onLatex(cb: (envelope: { id: string; update: LatexUpdate }) => void): () => void
    onMenuCommand(cb: (command: string) => void): () => void
  }
}
