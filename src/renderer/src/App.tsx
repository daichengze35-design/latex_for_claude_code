import { useCallback, useEffect, useRef, useState } from 'react'
import { TerminalView } from './components/TerminalView'
import { MathPanel } from './components/MathPanel'
import { SettingsPanel } from './components/SettingsPanel'
import type { CliDetection, LatexUpdate, Settings, TerminalInfo } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/types'

export function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [detection, setDetection] = useState<CliDetection | null>(null)
  const [terminal, setTerminal] = useState<TerminalInfo | null>(null)
  const [latex, setLatex] = useState<LatexUpdate | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  /** Pixels, or 0 to let the panel keep its default share of the window. */
  const [panelWidth, setPanelWidth] = useState(0)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [booting, setBooting] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)
  const bootstrapped = useRef(false)
  /** The live terminal, so the Copy menu item can read its selection. */
  const terminalInstance = useRef<{ getSelection(): string } | null>(null)

  const terminalId = terminal?.id ?? null
  const theme = useResolvedTheme(settings.theme)

  /* -------------------------------------------------------------- bootstrap */

  const startTerminal = useCallback(async (cwd?: string) => {
    try {
      setLatex(null)
      const info = await window.api.terminal.create({ cwd, cols: 100, rows: 30 })
      setTerminal(info)
      setNotice(null)
      return info
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
      return null
    }
  }, [])

  useEffect(() => {
    if (bootstrapped.current) return
    bootstrapped.current = true
    void (async () => {
      const loaded = await window.api.settings.get()
      setSettings(loaded)
      setPanelWidth(loaded.mathPanelWidth)
      // The formulas panel starts closed. Opening it is a deliberate act — the
      // terminal is the interface, and the panel is a reader for one thing in
      // it — so a saved preference does not open it by itself.
      applyTheme(loaded.theme)
      applyFontSize(loaded.fontSize)

      const det = await window.api.cli.detect()
      setDetection(det)
      setBooting(false)
      // Opening straight into the CLI is the point of the app.
      if (det.available) await startTerminal()
    })()
  }, [startTerminal])

  /* ------------------------------------------------------------------ events */

  useEffect(() => {
    const offLatex = window.api.events.onLatex(({ id, update }) => {
      // Only the terminal on screen. Creating a session does not stop the one
      // before it, so an older session can still be working and reporting — and
      // its conversation is not the one in front of the user.
      if (id !== terminalId) return
      setLatex(update)
    })
    return offLatex
  }, [terminalId])

  useEffect(() => {
    const offTerminal = window.api.events.onTerminal(({ id, event }) => {
      if (event.kind === 'exit') {
        setTerminal((current) =>
          current && current.id === id
            ? { ...current, status: 'exited', exitCode: event.exitCode }
            : current,
        )
      }
    })
    return offTerminal
  }, [])

  /*
   * Opening the panel re-reads the whole conversation.
   *
   * The transcript reader is incremental and only holds what has arrived during
   * this run, so without this the panel would open nearly empty on any session
   * that was already under way.
   */
  useEffect(() => {
    if (!panelOpen || !terminalId) return
    void window.api.terminal.reloadLatex(terminalId)
  }, [panelOpen, terminalId])

  /* ------------------------------------------------------------ menu commands */

  useEffect(() => {
    const off = window.api.events.onMenuCommand((command) => {
      switch (command) {
        case 'new-session':
        case 'restart-session':
          void startTerminal()
          break
        case 'choose-directory':
          void (async () => {
            const dir = await window.api.cli.browseDir()
            if (!dir) return
            const next = await window.api.settings.set({ defaultCwd: dir })
            setSettings(next)
            await startTerminal(dir)
          })()
          break
        case 'settings':
          setSettingsOpen(true)
          break
        case 'toggle-latex':
          setPanelOpen((v) => !v)
          break
        case 'copy-selection': {
          const selection = terminalInstance.current?.getSelection() ?? ''
          if (selection) void window.api.system.copyText(selection)
          break
        }
        case 'font-increase':
          void nudgeFont(settings, setSettings, +1)
          break
        case 'font-decrease':
          void nudgeFont(settings, setSettings, -1)
          break
        case 'font-reset':
          void nudgeFont(settings, setSettings, 0)
          break
        default:
          break
      }
    })
    return off
  }, [settings, startTerminal])

  /* ------------------------------------------------------------------- views */

  if (booting) {
    return <div className="splash">Checking for the Claude Code CLI…</div>
  }

  if (detection && !detection.available) {
    return (
      <div className="splash">
        <div className="splash-title">Claude Code CLI not found</div>
        <p>{detection.error}</p>
        <p>
          Install it with <code>npm i -g @anthropic-ai/claude-code</code>, or point the app at an
          existing binary.
        </p>
        <button type="button" className="btn-primary" onClick={() => setSettingsOpen(true)}>
          Open settings
        </button>
        {settingsOpen && (
          <SettingsPanel
            settings={settings}
            onClose={() => setSettingsOpen(false)}
            onSaved={(next) => {
              setSettings(next)
              void window.api.cli.detect().then(setDetection)
            }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="app">
      <main className="terminal-pane">
        <TerminalView
          terminalId={terminalId}
          theme={theme}
          fontSize={settings.fontSize}
          fontFamily={settings.fontFamily}
          scrollback={settings.scrollback}
          onResize={(cols, rows) => {
            if (terminalId) void window.api.terminal.resize(terminalId, cols, rows)
          }}
          onTitle={(title) => {
            document.title = title
            // The CLI titles its window with the conversation it is showing.
            // That name is how the panel finds a conversation's turns — the
            // only way it can, since opening one writes nothing to disk until
            // the next turn.
            if (terminalId) void window.api.terminal.setTitle(terminalId, title)
          }}
          instanceRef={terminalInstance}
        />

        {/* Deliberately just three small controls: the terminal itself is the
            interface, so chrome is kept to a minimum. */}
        <div className="overlay-controls">
          <button
            type="button"
            className="overlay-btn"
            onClick={() => void startTerminal()}
            title="New session (Ctrl+N)"
          >
            new
          </button>
          <button
            type="button"
            className={`overlay-btn${panelOpen ? ' on' : ''}`}
            onClick={() => setPanelOpen((v) => !v)}
            title="Toggle formulas panel (Ctrl+M)"
          >
            ∑
          </button>
          <button
            type="button"
            className="overlay-btn"
            onClick={() => setSettingsOpen(true)}
            title="Settings (Ctrl+,)"
          >
            ⚙
          </button>
        </div>

        {notice && (
          <div className="terminfo">
            {notice}
            <button type="button" className="btn-ghost" onClick={() => setNotice(null)}>
              ✕
            </button>
          </div>
        )}

        {terminal?.status === 'exited' && (
          <div className="terminfo">
            Claude Code exited{terminal.exitCode != null ? ` (code ${terminal.exitCode})` : ''}.
            <button type="button" className="btn-ghost" onClick={() => void startTerminal()}>
              restart
            </button>
          </div>
        )}
      </main>

      {panelOpen && (
        <MathPanel
          update={latex}
          width={panelWidth}
          onResize={setPanelWidth}
          // Written once the drag is over rather than on every frame of it: the
          // width is a preference, not something worth a settings write a
          // hundred times a second.
          onResizeEnd={(width) => void rememberPanelWidth(width)}
          onClose={() => setPanelOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSaved={(next) => {
            setSettings(next)
            applyTheme(next.theme)
            applyFontSize(next.fontSize)
          }}
        />
      )}
    </div>
  )
}

/* -------------------------------------------------------------------- theme */

/**
 * Resolves 'system' against the OS preference and keeps it in step, so a
 * theme change while the app is open is picked up without a restart.
 */
function useResolvedTheme(pref: Settings['theme']): 'light' | 'dark' {
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  )

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent): void => setSystemDark(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolved = pref === 'system' ? (systemDark ? 'dark' : 'light') : pref
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved)
    document.documentElement.style.colorScheme = resolved
  }, [resolved])
  return resolved
}

function applyTheme(theme: Settings['theme']): void {
  const resolved =
    theme === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : theme
  document.documentElement.setAttribute('data-theme', resolved)
  document.documentElement.style.colorScheme = resolved
}

function applyFontSize(size: number): void {
  document.documentElement.style.setProperty('--font-size', `${size}px`)
}

/** Remembers the width the formulas panel was dragged to. */
async function rememberPanelWidth(width: number): Promise<void> {
  await window.api.settings.set({ mathPanelWidth: width })
}

/** `delta` of 0 resets to the default of 14px. */
async function nudgeFont(
  settings: Settings,
  setSettings: (s: Settings) => void,
  delta: number,
): Promise<void> {
  const fontSize = delta === 0 ? 14 : Math.min(24, Math.max(9, settings.fontSize + delta))
  setSettings(await window.api.settings.set({ fontSize }))
}
