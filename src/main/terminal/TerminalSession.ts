/**
 * One Claude Code process running in a pseudo-terminal.
 *
 * This does no interpretation of the CLI's output whatsoever — bytes come out
 * of the PTY and go straight to the renderer's terminal emulator. That is the
 * whole point: because the CLI believes it is talking to a real terminal, it
 * draws its own banner, prompt box, spinner and status line, and the front-end
 * gets a pixel-accurate copy for free rather than a hand-built imitation.
 */
import * as pty from 'node-pty'
import type { IPty } from 'node-pty'
import type { CreateTerminalOptions, TerminalInfo } from '@shared/types'

export interface TerminalSessionDeps {
  onData: (data: string) => void
  onExit: (exitCode: number | null) => void
}

/**
 * Variables that identify the *parent* Claude Code session.
 *
 * If the app is launched from a shell that is itself inside a Claude Code
 * session, these are inherited, and the child CLI concludes it is a nested
 * sub-session: it prints "Transcript saving is off — inherited
 * CLAUDE_CODE_CHILD_SESSION marker" and stops writing its transcript. That
 * transcript is exactly what the maths panel reads, so the session must be
 * started as a clean top-level one.
 *
 * Authentication and provider settings (`ANTHROPIC_*`) are deliberately left
 * alone — those are the user's credentials and are needed to run at all.
 */
const PARENT_SESSION_VARS = [
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_PID',
  'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
  // Session-scoped overrides the CLI itself treats as beating the interactive
  // setting, which would make /effort appear to do nothing. A persistent
  // default belongs in Settings -> Extra CLI arguments (`--effort`).
  'CLAUDE_CODE_EFFORT_LEVEL',
  'CLAUDE_EFFORT',
]

export class TerminalSession {
  readonly id: string
  readonly cliPath: string
  info: TerminalInfo

  private term: IPty | null = null
  private deps: TerminalSessionDeps

  constructor(
    id: string,
    cliPath: string,
    opts: CreateTerminalOptions,
    deps: TerminalSessionDeps,
  ) {
    this.id = id
    this.cliPath = cliPath
    this.deps = deps
    this.info = {
      id,
      cwd: opts.cwd ?? process.cwd(),
      cols: opts.cols ?? 80,
      rows: opts.rows ?? 24,
      status: 'running',
      startedAt: Date.now(),
      cliPath,
    }
  }

  /** Builds the environment the CLI is launched with. Exposed for testing. */
  static buildEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(base)) {
      if (typeof v === 'string') env[k] = v
    }
    // A terminal name is what makes the CLI choose its interactive TUI rather
    // than falling back to plain, non-interactive output.
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'
    // Inherited CI markers would suppress colour and interactivity.
    delete env.CI
    delete env.CONTINUOUS_INTEGRATION
    for (const key of PARENT_SESSION_VARS) delete env[key]
    return env
  }

  spawn(args: string[]): void {
    const env = TerminalSession.buildEnv()

    this.term = pty.spawn(this.cliPath, args, {
      name: 'xterm-256color',
      cols: this.info.cols,
      rows: this.info.rows,
      cwd: this.info.cwd,
      env,
      // No `encoding` here on purpose: node-pty rejects it on Windows
      // ("Setting encoding on Windows is not supported") and ConPTY already
      // emits UTF-8, which is what xterm.js and the transcript reader expect.
    })

    this.term.onData((data) => this.deps.onData(data))
    this.term.onExit(({ exitCode }) => {
      this.info = { ...this.info, status: 'exited', exitCode }
      this.deps.onExit(exitCode)
    })
  }

  write(data: string): void {
    this.term?.write(data)
  }

  resize(cols: number, rows: number): void {
    if (cols < 1 || rows < 1) return
    this.info = { ...this.info, cols, rows }
    try {
      this.term?.resize(cols, rows)
    } catch {
      // The process can exit between the check and the resize.
    }
  }

  kill(): void {
    const term = this.term
    if (!term) return
    this.term = null
    try {
      term.kill()
    } catch {
      // node-pty on Windows occasionally throws from its console-list helper
      // during teardown; the process is already gone by that point.
    }
  }
}
