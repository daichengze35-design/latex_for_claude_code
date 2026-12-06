import { useCallback, useEffect, useRef, type MutableRefObject } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import { anchorIme } from '../lib/imeAnchor'

/**
 * xterm.js terminal themes.
 *
 * The dark palette matches the real Claude Code TUI: a true black background
 * rather than a dark grey, so the window is indistinguishable from a console.
 */
const DARK_THEME = {
  background: '#000000',
  foreground: '#d6d6d6',
  cursor: '#d97757',
  cursorAccent: '#000000',
  selectionBackground: 'rgba(217, 119, 87, 0.30)',
  black: '#1c1c1c',
  red: '#ff7b72',
  green: '#7ec699',
  yellow: '#e6b450',
  blue: '#7cc7ff',
  magenta: '#c4a7ff',
  cyan: '#7fdbca',
  white: '#d6d6d6',
  brightBlack: '#5c5c5c',
  brightRed: '#ffa198',
  brightGreen: '#a3d977',
  brightYellow: '#ffd479',
  brightBlue: '#a5d8ff',
  brightMagenta: '#dcc4ff',
  brightCyan: '#a0f0e0',
  brightWhite: '#ffffff',
}

const LIGHT_THEME = {
  background: '#ffffff',
  foreground: '#1f1f1f',
  cursor: '#b8542c',
  cursorAccent: '#ffffff',
  selectionBackground: 'rgba(184, 84, 44, 0.22)',
  black: '#1f1f1f',
  red: '#b3261e',
  green: '#2e7d4f',
  yellow: '#8a6100',
  blue: '#005f87',
  magenta: '#6a3ea1',
  cyan: '#00695c',
  white: '#5f5f5f',
  brightBlack: '#6b6b6b',
  brightRed: '#c62828',
  brightGreen: '#2e7d32',
  brightYellow: '#9a6a00',
  brightBlue: '#0277bd',
  brightMagenta: '#7b1fa2',
  brightCyan: '#00838f',
  brightWhite: '#000000',
}

interface Props {
  terminalId: string | null
  theme: 'light' | 'dark'
  fontSize: number
  fontFamily: string
  scrollback: number
  /** Called with the fitted size so the PTY can be kept in step. */
  onResize(cols: number, rows: number): void
  /** Called with the CLI's own window title, when it sets one. */
  onTitle(title: string): void
  /** Filled with the live terminal so the host can read its selection. */
  instanceRef?: MutableRefObject<{ getSelection(): string } | null>
}

export function TerminalView({
  terminalId,
  theme,
  fontSize,
  fontFamily,
  scrollback,
  onResize,
  onTitle,
  instanceRef,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const onResizeRef = useRef(onResize)
  const onTitleRef = useRef(onTitle)
  onResizeRef.current = onResize
  onTitleRef.current = onTitle

  const fit = useCallback(() => {
    const term = termRef.current
    const fitAddon = fitRef.current
    const host = hostRef.current
    if (!term || !fitAddon || !host) return
    // Fitting a zero-sized element produces nonsense dimensions.
    if (host.clientWidth < 8 || host.clientHeight < 8) return
    try {
      fitAddon.fit()
      // Focusing xterm's hidden textarea makes the browser scroll the nearest
      // scrollable ancestor. The stylesheet keeps this box unscrollable, and
      // this is the backstop for anything that slips through.
      host.scrollLeft = 0
      host.scrollTop = 0
      onResizeRef.current(term.cols, term.rows)
    } catch {
      /* the host is mid-layout */
    }
  }, [])

  // Build the terminal once; option changes are applied separately below so a
  // settings tweak never tears down the screen buffer.
  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const term = new Terminal({
      fontFamily,
      fontSize,
      // 1.0, not the 1.2 that looks comfortable for prose: a real terminal has
      // no extra leading, and any padding shows up as seams through artwork
      // drawn with block glyphs — starting with Claude Code's own banner.
      lineHeight: 1.0,
      letterSpacing: 0,
      cursorBlink: true,
      // The CLI underlines links; make them clickable through the OS browser.
      allowProposedApi: true,
      scrollback,
      convertEol: false,
      macOptionIsMeta: true,
      theme: theme === 'dark' ? DARK_THEME : LIGHT_THEME,
    })
    const fitAddon = new FitAddon()
    term.loadAddon(fitAddon)

    /*
     * The WebGL renderer, for one specific reason: xterm draws block-element
     * and box-drawing characters procedurally (its `customGlyphs` option) only
     * on a canvas-backed renderer. The default DOM renderer falls back to the
     * font, and ordinary monospace fonts leave a sliver of side bearing on
     * U+2588 and friends — which shows through Claude Code's own banner as
     * seams dividing the mascot into stripes.
     *
     * Loading is best-effort: without WebGL the addon throws and the terminal
     * carries on with the DOM renderer, seams and all.
     */
    try {
      const webgl = new WebglAddon()
      // A context loss would otherwise leave a blank terminal for good.
      webgl.onContextLoss(() => webgl.dispose())
      term.loadAddon(webgl)
    } catch {
      /* no WebGL available; the DOM renderer is a working fallback */
    }
    term.loadAddon(
      new WebLinksAddon((_event, uri) => {
        void window.api.system.openExternal(uri)
      }),
    )

    term.open(host)
    termRef.current = term
    fitRef.current = fitAddon
    if (instanceRef) instanceRef.current = term

    /*
     * Clipboard behaviour, following the convention terminal emulators use:
     * Ctrl+Shift+C always copies, and plain Ctrl+C copies only when something
     * is selected — otherwise it is left to reach the CLI as an interrupt.
     * Returning false stops xterm forwarding the key to the PTY.
     */
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true
      if (!(event.ctrlKey || event.metaKey)) return true
      if (event.code !== 'KeyC') return true

      const selection = term.getSelection()
      if (!event.shiftKey && !selection) return true

      if (selection) {
        void window.api.system.copyText(selection)
        term.clearSelection()
      }
      return false
    })
    term.onTitleChange((title) => {
      if (title) onTitleRef.current(title)
    })

    // Every keystroke and paste goes to the PTY untouched.
    const dataSub = term.onData((data) => {
      if (terminalId) void window.api.terminal.write(terminalId, data)
    })

    // Browser-level paste so Ctrl+V works even though xterm handles keys.
    const onPaste = (e: ClipboardEvent): void => {
      const text = e.clipboardData?.getData('text')
      if (!text || !terminalId) return
      e.preventDefault()
      void window.api.terminal.write(terminalId, text)
    }
    host.addEventListener('paste', onPaste)

    const observer = new ResizeObserver(() => {
      // Coalesce bursts of resize events into one fit.
      requestAnimationFrame(fit)
    })
    observer.observe(host)
    requestAnimationFrame(fit)

    // If anything ever scrolls this box, put it straight back.
    const onScroll = (): void => {
      if (host.scrollLeft !== 0) host.scrollLeft = 0
      if (host.scrollTop !== 0) host.scrollTop = 0
    }
    host.addEventListener('scroll', onScroll)

    /*
     * IME anchoring.
     *
     * xterm re-anchors both the composition view and the helper textarea on
     * every composition update — and the textarea is the one that matters,
     * because the operating system draws the pinyin against its caret. Both
     * have to be corrected each time rather than once, and the observers are
     * detached around our own write so it does not retrigger them.
     */
    const compositionView = host.querySelector<HTMLElement>('.composition-view')
    const textarea = host.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')
    const screenEl = host.querySelector<HTMLElement>('.xterm-screen')
    const watch: MutationObserverInit = { attributes: true, attributeFilter: ['style', 'class'] }
    let imeObserver: MutationObserver | null = null
    let reposition: (() => void) | null = null

    if (compositionView && textarea && screenEl) {
      const view = compositionView
      const attach = (): void => {
        imeObserver?.observe(view, watch)
        imeObserver?.observe(textarea, watch)
      }
      reposition = (): void => {
        const term = termRef.current
        // Outside composition xterm's own placement is correct; leave it be.
        if (!term || !view.classList.contains('active')) return
        imeObserver?.disconnect()
        // Cell geometry comes from the rendered screen, never from the textarea
        // we are about to move — reading our own output back would drift.
        anchorIme(term, screenEl.getBoundingClientRect(), textarea, view)
        attach()
      }
      imeObserver = new MutationObserver(() => reposition?.())
      attach()
      // Composition starts on the textarea, before the view is shown.
      textarea.addEventListener('compositionstart', () => reposition?.())
    }

    return () => {
      host.removeEventListener('paste', onPaste)
      host.removeEventListener('scroll', onScroll)
      if (textarea && reposition) textarea.removeEventListener('compositionstart', reposition)
      imeObserver?.disconnect()
      observer.disconnect()
      dataSub.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
      if (instanceRef) instanceRef.current = null
    }
    // Intentionally not re-running on font/theme changes — see below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalId])

  // Apply appearance changes to the live terminal.
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options.fontSize = fontSize
    term.options.fontFamily = fontFamily
    term.options.scrollback = scrollback
    term.options.theme = theme === 'dark' ? DARK_THEME : LIGHT_THEME
    requestAnimationFrame(fit)
  }, [fontSize, fontFamily, scrollback, theme, fit])

  // Stream PTY output into the terminal.
  useEffect(() => {
    if (!terminalId) return
    const unsubscribe = window.api.events.onTerminal(({ id, event }) => {
      if (id !== terminalId) return
      const term = termRef.current
      if (!term) return
      if (event.kind === 'data') term.write(event.data)
      else if (event.kind === 'spawned') {
        // A fresh process owns the screen now.
        term.reset()
        requestAnimationFrame(fit)
      }
    })
    return unsubscribe
  }, [terminalId, fit])

  return <div className="terminal-host" ref={hostRef} />
}
