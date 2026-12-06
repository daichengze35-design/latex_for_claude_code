/**
 * Every IPC channel the app uses, in one place.
 *
 * The preload script refuses to forward anything not listed here, so a
 * compromised renderer cannot reach arbitrary main-process handlers.
 */

export const INVOKE = {
  cliDetect: 'cli:detect',
  cliBrowse: 'cli:browse',
  cliBrowseDir: 'cli:browseDir',

  terminalCreate: 'terminal:create',
  terminalWrite: 'terminal:write',
  terminalResize: 'terminal:resize',
  terminalKill: 'terminal:kill',
  terminalList: 'terminal:list',
  terminalLatexReload: 'terminal:latexReload',
  terminalSetTitle: 'terminal:setTitle',

  settingsGet: 'settings:get',
  settingsSet: 'settings:set',

  systemOpenExternal: 'system:openExternal',
  systemCopyText: 'system:copyText',
} as const

/**
 * Synchronous channel, used at most once per window: the renderer needs the
 * resolved theme before its first paint to avoid a flash of the wrong theme,
 * so it cannot wait on an async invoke.
 */
export const SYNC = {
  resolveTheme: 'settings:resolveThemeSync',
} as const

export const PUSH = {
  terminalEvent: 'terminal:event',
  latexUpdate: 'terminal:latex',
  /** Menu accelerators are dispatched to the renderer through this channel. */
  menuCommand: 'app:menuCommand',
} as const

export type InvokeChannel = (typeof INVOKE)[keyof typeof INVOKE]
export type PushChannel = (typeof PUSH)[keyof typeof PUSH]

export const INVOKE_CHANNELS: readonly string[] = Object.values(INVOKE)
export const PUSH_CHANNELS: readonly string[] = Object.values(PUSH)
