/**
 * All main-process IPC handlers.
 *
 * Handlers validate their own payloads: the renderer is treated as untrusted,
 * since everything it displays originates in a PTY stream.
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { INVOKE, PUSH, SYNC } from '@shared/channels'
import { DEFAULT_SETTINGS, LATEX_SYSTEM_PROMPT, type Settings } from '@shared/types'
import { detectCli } from './cliDetect'
import { resolveDefaultCwd } from './workingDirectory'
import { getSettings, setSettings } from './settings'
import type { TerminalManager } from './terminal/TerminalManager'
import type { LatexUpdate, TerminalEvent } from '@shared/types'

function asString(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v) throw new Error(`Invalid "${field}": expected a non-empty string.`)
  return v
}

export interface IpcContext {
  terminals: TerminalManager
  getWindow: () => BrowserWindow | null
  /** Resolve the CLI path, or throw with a message the UI can show. */
  resolveCliPath: () => Promise<string>
}

export function registerIpc(ctx: IpcContext): void {
  const { terminals } = ctx

  /* ------------------------------------------------------------------- CLI */

  ipcMain.handle(INVOKE.cliDetect, async () => detectCli(getSettings().cliPath))

  ipcMain.handle(INVOKE.cliBrowse, async () => {
    const win = ctx.getWindow()
    if (!win) return null
    const res = await dialog.showOpenDialog(win, {
      title: 'Select the Claude Code executable',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Executable', extensions: ['exe', 'cmd', 'bat'] }]
          : [{ name: 'All files', extensions: ['*'] }],
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  ipcMain.handle(INVOKE.cliBrowseDir, async () => {
    const win = ctx.getWindow()
    if (!win) return null
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose a working directory',
      properties: ['openDirectory', 'createDirectory'],
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  /* -------------------------------------------------------------- terminal */

  ipcMain.handle(INVOKE.terminalCreate, async (_e, raw: unknown) => {
    const p = (raw ?? {}) as Record<string, unknown>
    const settings = getSettings()
    const cliPath = await ctx.resolveCliPath()

    const cols = typeof p.cols === 'number' ? Math.floor(p.cols) : 80
    const rows = typeof p.rows === 'number' ? Math.floor(p.rows) : 24

    // Arguments come from settings plus whatever the caller supplied, split on
    // whitespace. They are passed to the CLI as an argv array, never a shell
    // string, so quoting cannot be used to smuggle a second command.
    // If the user already passes their own --append-system-prompt, theirs wins:
    // silently adding a second one would override it, since the flag replaces
    // rather than accumulates.
    const userSetPrompt = /--append-system-prompt/.test(settings.extraArgs)
    // Same courtesy for effort: an explicit --effort in the extra arguments is
    // the user's own choice and must not be duplicated or overridden.
    const userSetEffort = /--effort/.test(settings.extraArgs)

    const extra = [
      ...settings.extraArgs.split(/\s+/).filter(Boolean),
      ...(settings.latexPrompt && !userSetPrompt
        ? ['--append-system-prompt', LATEX_SYSTEM_PROMPT]
        : []),
      ...(settings.defaultEffort && !userSetEffort
        ? ['--effort', settings.defaultEffort]
        : []),
      ...(Array.isArray(p.args) ? p.args.filter((a): a is string => typeof a === 'string') : []),
    ]

    const cwd =
      typeof p.cwd === 'string' && p.cwd
        ? p.cwd
        : settings.defaultCwd ||
          resolveDefaultCwd({
            portableDir: process.env.PORTABLE_EXECUTABLE_DIR,
            isPackaged: app.isPackaged,
            exePath: app.getPath('exe'),
            devCwd: process.cwd(),
          })

    return terminals.create(cliPath, { cwd, cols, rows }, extra)
  })

  ipcMain.handle(INVOKE.terminalWrite, async (_e, raw: unknown) => {
    const p = (raw ?? {}) as Record<string, unknown>
    // Keystrokes are written to the PTY verbatim — that is the entire contract.
    terminals.write(asString(p.id, 'id'), typeof p.data === 'string' ? p.data : '')
  })

  ipcMain.handle(INVOKE.terminalResize, async (_e, raw: unknown) => {
    const p = (raw ?? {}) as Record<string, unknown>
    const cols = Number(p.cols)
    const rows = Number(p.rows)
    if (!Number.isFinite(cols) || !Number.isFinite(rows)) return
    terminals.resize(asString(p.id, 'id'), Math.floor(cols), Math.floor(rows))
  })

  ipcMain.handle(INVOKE.terminalKill, async (_e, raw: unknown) => {
    terminals.kill(asString((raw as Record<string, unknown>)?.id, 'id'))
  })

  ipcMain.handle(INVOKE.terminalList, async () => terminals.list())

  // Sent when the maths panel is opened: the tail reader is incremental, so it
  // holds only what has arrived since the session started. This asks it to go
  // back to the beginning of the transcript and push the whole conversation.
  ipcMain.handle(INVOKE.terminalLatexReload, async (_e, raw: unknown) => {
    terminals.reloadLatex(asString((raw as Record<string, unknown>)?.id, 'id'))
  })

  // The renderer's terminal emulator is what parses the title the CLI sets, so
  // this is the one piece of the CLI's output that has to be handed back: it
  // names the conversation, which is what the maths panel has to read.
  ipcMain.handle(INVOKE.terminalSetTitle, async (_e, raw: unknown) => {
    const p = (raw ?? {}) as Record<string, unknown>
    terminals.setTitle(asString(p.id, 'id'), typeof p.title === 'string' ? p.title : '')
  })

  /* -------------------------------------------------------------- settings */

  ipcMain.handle(INVOKE.settingsGet, async () => getSettings())

  ipcMain.handle(INVOKE.settingsSet, async (_e, raw: unknown) => {
    const patch = (raw ?? {}) as Partial<Settings>
    // Whitelist: never let arbitrary keys into the settings file.
    const clean: Partial<Settings> = {}
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      if (key in patch && patch[key] !== undefined) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ;(clean as any)[key] = patch[key]
      }
    }
    return setSettings(clean)
  })

  /* ---------------------------------------------------------------- system */

  // Synchronous by necessity: the renderer resolves the theme before first
  // paint. Registered with `on`/`returnValue` rather than `handle`.
  ipcMain.on(SYNC.resolveTheme, (event) => {
    const pref = getSettings().theme
    event.returnValue =
      pref === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : pref
  })

  // Copying is done here rather than in the renderer: navigator.clipboard is
  // not reliably available on a file:// page, which is how a packaged build
  // loads.
  ipcMain.handle(INVOKE.systemCopyText, async (_e, raw: unknown) => {
    const text = (raw as Record<string, unknown> | undefined)?.text
    if (typeof text === 'string' && text) clipboard.writeText(text)
  })

  ipcMain.handle(INVOKE.systemOpenExternal, async (_e, raw: unknown) => {
    const url = (raw as Record<string, unknown> | undefined)?.url
    if (typeof url !== 'string') return
    // Only ever hand http(s) to the OS — never file:, javascript: and friends.
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
    await shell.openExternal(url)
  })
}

export function pushTerminalEvent(
  win: BrowserWindow | null,
  id: string,
  event: TerminalEvent,
): void {
  if (!win || win.isDestroyed()) return
  win.webContents.send(PUSH.terminalEvent, { id, event })
}

export function pushLatex(win: BrowserWindow | null, id: string, update: LatexUpdate): void {
  if (!win || win.isDestroyed()) return
  win.webContents.send(PUSH.latexUpdate, { id, update })
}
