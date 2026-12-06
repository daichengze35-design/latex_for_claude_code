/**
 * Preload bridge.
 *
 * The renderer runs sandboxed with context isolation, so this is the only
 * surface it can reach the main process through. Channels come from the shared
 * whitelist rather than being passed in by the caller — the renderer can never
 * name an arbitrary channel.
 */
import { contextBridge, ipcRenderer } from 'electron'
import { INVOKE, PUSH, SYNC } from '@shared/channels'
import type {
  CliDetection,
  CreateTerminalOptions,
  LatexUpdate,
  Settings,
  StudioApi,
  TerminalEvent,
  TerminalInfo,
} from '@shared/types'

const invoke = <T>(channel: string, payload?: unknown): Promise<T> =>
  ipcRenderer.invoke(channel, payload) as Promise<T>

const api: StudioApi = {
  cli: {
    detect: () => invoke<CliDetection>(INVOKE.cliDetect),
    browse: () => invoke<string | null>(INVOKE.cliBrowse),
    browseDir: () => invoke<string | null>(INVOKE.cliBrowseDir),
  },

  terminal: {
    create: (opts: CreateTerminalOptions) => invoke<TerminalInfo>(INVOKE.terminalCreate, opts),
    write: (id: string, data: string) => invoke<void>(INVOKE.terminalWrite, { id, data }),
    resize: (id: string, cols: number, rows: number) =>
      invoke<void>(INVOKE.terminalResize, { id, cols, rows }),
    kill: (id: string) => invoke<void>(INVOKE.terminalKill, { id }),
    list: () => invoke<TerminalInfo[]>(INVOKE.terminalList),
    reloadLatex: (id: string) => invoke<void>(INVOKE.terminalLatexReload, { id }),
    setTitle: (id: string, title: string) => invoke<void>(INVOKE.terminalSetTitle, { id, title }),
  },

  settings: {
    get: () => invoke<Settings>(INVOKE.settingsGet),
    set: (patch: Partial<Settings>) => invoke<Settings>(INVOKE.settingsSet, patch),
  },

  system: {
    openExternal: (url: string) => invoke<void>(INVOKE.systemOpenExternal, { url }),
    copyText: (text: string) => invoke<void>(INVOKE.systemCopyText, { text }),
    // Synchronous by design — see the SYNC channel documentation.
    initialTheme: () => ipcRenderer.sendSync(SYNC.resolveTheme) as 'light' | 'dark',
  },

  events: {
    onTerminal: (cb: (envelope: { id: string; event: TerminalEvent }) => void) => {
      const listener = (_e: unknown, envelope: { id: string; event: TerminalEvent }): void =>
        cb(envelope)
      ipcRenderer.on(PUSH.terminalEvent, listener)
      return (): void => {
        ipcRenderer.removeListener(PUSH.terminalEvent, listener)
      }
    },

    onLatex: (cb: (envelope: { id: string; update: LatexUpdate }) => void) => {
      const listener = (_e: unknown, envelope: { id: string; update: LatexUpdate }): void =>
        cb(envelope)
      ipcRenderer.on(PUSH.latexUpdate, listener)
      return (): void => {
        ipcRenderer.removeListener(PUSH.latexUpdate, listener)
      }
    },

    onMenuCommand: (cb: (command: string) => void) => {
      const listener = (_e: unknown, command: string): void => cb(command)
      ipcRenderer.on(PUSH.menuCommand, listener)
      return (): void => {
        ipcRenderer.removeListener(PUSH.menuCommand, listener)
      }
    },
  },
}

contextBridge.exposeInMainWorld('api', api)
