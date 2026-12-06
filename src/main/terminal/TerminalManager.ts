/**
 * Registry of pseudo-terminal sessions.
 *
 * One window drives one CLI process; the map exists so a session can be
 * replaced (new session, changed working directory) without leaking the old
 * process or its transcript reader.
 */
import { randomUUID } from 'node:crypto'
import { TerminalSession } from './TerminalSession'
import { AssistantTextTail } from './AssistantTextTail'
import type { CreateTerminalOptions, LatexUpdate, TerminalInfo } from '@shared/types'

export interface TerminalManagerDeps {
  onData: (id: string, data: string) => void
  onExit: (id: string, exitCode: number | null) => void
  onLatex: (id: string, update: LatexUpdate) => void
}

export class TerminalManager {
  private sessions = new Map<string, TerminalSession>()
  private tails = new Map<string, AssistantTextTail>()
  private deps: TerminalManagerDeps

  constructor(deps: TerminalManagerDeps) {
    this.deps = deps
  }

  create(cliPath: string, opts: CreateTerminalOptions, args: string[]): TerminalInfo {
    const id = randomUUID()
    const session = new TerminalSession(
      id,
      cliPath,
      opts,
      {
        onData: (data) => this.deps.onData(id, data),
        onExit: (exitCode) => {
          this.stopTail(id)
          this.deps.onExit(id, exitCode)
        },
      },
    )
    this.sessions.set(id, session)
    session.spawn(args)

    // Feed the maths panel from the transcript this session writes. The reader
    // is given the moment the terminal started so it can tell this session's
    // transcript from the ones earlier sessions left in the same directory.
    const tail = new AssistantTextTail(
      session.info.cwd,
      (update) => this.deps.onLatex(id, update),
      { startedAt: session.info.startedAt },
    )
    this.tails.set(id, tail)
    tail.start()

    return session.info
  }

  get(id: string): TerminalSession | undefined {
    return this.sessions.get(id)
  }

  private require(id: string): TerminalSession {
    const session = this.sessions.get(id)
    if (!session) throw new Error(`Unknown terminal: ${id}`)
    return session
  }

  write(id: string, data: string): void {
    this.require(id).write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    this.require(id).resize(cols, rows)
  }

  list(): TerminalInfo[] {
    return [...this.sessions.values()].map((s) => s.info)
  }

  /** Re-read the whole transcript and push it, for a freshly opened panel. */
  reloadLatex(id: string): void {
    this.tails.get(id)?.reload()
  }

  /** The conversation the CLI says this terminal is showing, by its name. */
  setTitle(id: string, title: string): void {
    this.tails.get(id)?.setTitle(title)
  }

  private stopTail(id: string): void {
    this.tails.get(id)?.stop()
    this.tails.delete(id)
  }

  kill(id: string): void {
    const session = this.sessions.get(id)
    if (!session) return
    session.kill()
    this.stopTail(id)
    this.sessions.delete(id)
  }

  killAll(): void {
    for (const id of [...this.sessions.keys()]) this.kill(id)
  }
}
