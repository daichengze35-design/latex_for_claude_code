/**
 * Application menu.
 *
 * This is not cosmetic. On Windows and Linux, Electron only wires the standard
 * clipboard accelerators (Ctrl+C/V/X/A) when a menu declares them via roles —
 * without this, selecting text in the transcript and pressing Ctrl+C does
 * nothing. Since the app is a terminal, those shortcuts matter more than usual.
 */
import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { PUSH } from '@shared/channels'

export type MenuCommand =
  | 'new-session'
  | 'restart-session'
  | 'choose-directory'
  | 'settings'
  | 'toggle-latex'
  | 'copy-selection'
  | 'font-increase'
  | 'font-decrease'
  | 'font-reset'

const isMac = process.platform === 'darwin'
const mod = isMac ? 'Cmd' : 'Ctrl'

export function buildMenu(getWindow: () => BrowserWindow | null): void {
  const send = (command: MenuCommand) => (): void => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(PUSH.menuCommand, command)
  }

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? ([{ role: 'appMenu' }] as MenuItemConstructorOptions[]) : []),
    {
      label: 'Session',
      submenu: [
        { label: 'New Session', accelerator: `${mod}+N`, click: send('new-session') },
        { label: 'Restart Session', accelerator: `${mod}+R`, click: send('restart-session') },
        {
          label: 'Working Directory…',
          accelerator: `${mod}+Shift+O`,
          click: send('choose-directory'),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        {
          // Not Ctrl+C: this is a terminal, and the terminal needs Ctrl+C for
          // itself. A menu accelerator is handled before the page sees the key,
          // so binding copy to it would silently stop Ctrl+C reaching the CLI —
          // both breaking "copy" and removing the only way to interrupt a
          // running agent. Ctrl+Shift+C is the convention for terminals.
          label: 'Copy',
          accelerator: `${mod}+Shift+C`,
          click: send('copy-selection'),
        },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Toggle Maths Panel',
          accelerator: `${mod}+M`,
          click: send('toggle-latex'),
        },
        { type: 'separator' },
        { label: 'Increase Font Size', accelerator: `${mod}+Plus`, click: send('font-increase') },
        { label: 'Decrease Font Size', accelerator: `${mod}+-`, click: send('font-decrease') },
        { label: 'Reset Font Size', accelerator: `${mod}+0`, click: send('font-reset') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged
          ? []
          : ([
              { type: 'separator' },
              { role: 'reload' },
              { role: 'toggleDevTools' },
            ] as MenuItemConstructorOptions[])),
      ],
    },
    {
      label: 'Settings',
      submenu: [{ label: 'Preferences…', accelerator: `${mod}+,`, click: send('settings') }],
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
