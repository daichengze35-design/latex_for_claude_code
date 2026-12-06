import { useCallback, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import type { ConversationTurn, LatexUpdate } from '@shared/types'

/**
 * KaTeX options.
 *
 * `throwOnError: false` makes a malformed formula degrade to its source in a
 * `.katex-error` span rather than aborting the render. `trust: false` blocks
 * the commands that could inject classes or URLs, and `maxExpand` caps macro
 * expansion so a pathological definition cannot hang the renderer.
 */
const KATEX_OPTIONS = {
  throwOnError: false,
  strict: 'ignore' as const,
  trust: false,
  maxExpand: 1000,
  maxSize: 50,
}

/**
 * The user's prompt with a `>` in front of every line, the way the terminal
 * shows it.
 *
 * The `>` is escaped, so Markdown renders it as a character. Left unescaped it
 * would be read as block-quote syntax, which draws a rule down the left edge
 * instead of showing the glyph — and would also let a prompt that begins with
 * `#` turn into a heading.
 */
function promptBlock(text: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `\\> ${line}` : '\\>'))
    .join('\n')
}

/**
 * The conversation as one Markdown document: every turn in order, prompts
 * prefixed, replies as written. LaTeX is untouched — `remark-math` and KaTeX
 * are what typeset it.
 */
export function conversationMarkdown(turns: ConversationTurn[]): string {
  return turns
    .map((turn) => (turn.role === 'user' ? promptBlock(turn.text) : turn.text))
    .join('\n\n')
}

/** Code spans and fenced blocks, where a backslash is a literal character. */
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g

/**
 * `remark-math` reads `$…$` and `$$…$$` and nothing else.
 *
 * Models routinely write TeX's own delimiters instead — `\(x\)` inline and
 * `\[x\]` display — and those are shown as their source: the backslash before
 * the parenthesis is an ordinary Markdown escape, so the panel prints
 * `(\mathrm{SO_2})` where a formula was meant. Rewriting them to the dollar
 * form before rendering is what makes those replies legible.
 *
 * Two details decide the exact output:
 *
 * - `$$…$$` is display maths only when it opens a block. In the middle of a
 *   line the same pair is read as inline maths and set small, so a `\[…\]`
 *   that starts a line is given lines of its own and one that does not is
 *   left inline rather than tearing the surrounding paragraph apart.
 * - `$` never pairs with itself: `$a$$b$` is one broken formula, not two. Two
 *   formulas written back to back therefore get a space between them.
 *
 * Code is copied through untouched: inside a code span or fence `\(` is text
 * the user meant to see, not maths.
 */
function rewriteTexDelimiters(text: string): string {
  let out = ''
  let i = 0

  const atLineStart = (): boolean => /(?:^|\n)[ \t]*$/.test(out)

  while (i < text.length) {
    const inline = text.startsWith('\\(', i)
    const display = text.startsWith('\\[', i)
    const close = inline ? '\\)' : '\\]'
    const end = inline || display ? text.indexOf(close, i + 2) : -1
    const body = end === -1 ? '' : text.slice(i + 2, end).trim()

    if (body) {
      // A formula butted against the previous one would close its neighbour's
      // opening `$` together with its own.
      if (out.endsWith('$')) out += ' '
      if (display) {
        out += atLineStart() ? `$$\n${body}\n$$` : `$$${body}$$`
      } else {
        out += `$${body}$`
      }
      i = end + 2
      if (text[i] === '$') out += ' '
      continue
    }

    out += text[i]
    i++
  }

  return out
}

/** The whole document, with TeX delimiters rewritten outside code. */
export function convertLatexDelimiters(markdown: string): string {
  return markdown
    .split(CODE)
    .map((part, index) => (index % 2 === 1 ? part : rewriteTexDelimiters(part)))
    .join('')
}

/**
 * Makes a half-written document safe to render.
 *
 * A reply is rendered while it is still arriving, so the text routinely ends in
 * the middle of a code fence or a `$$` block. Left alone, the unterminated
 * opener swallows everything that follows it: an odd ``` turns the remainder
 * into one code block and an odd `$$` turns it into one broken formula, so the
 * panel shows raw Markdown — which is what "it has content but typesets
 * nothing" looks like. Closing them bounds the damage to the part that is
 * genuinely unfinished, and the next poll replaces it with the real thing.
 */
export function closeOpenBlocks(markdown: string): string {
  let out = markdown

  if ((out.match(/^```/gm) ?? []).length % 2 === 1) out += '\n```'

  // Only prose counts: dollars inside a code block are literal characters.
  const prose = out.replace(/^```[\s\S]*?^```/gm, '')
  if ((prose.match(/\$\$/g) ?? []).length % 2 === 1) out += '\n$$'

  return out
}

/**
 * Width limits, in CSS pixels: narrow enough to be worth having, and never so
 * wide that the terminal — which is the actual interface — is squeezed out.
 */
const MIN_WIDTH = 320
const MAX_WIDTH = 720
/** What the terminal keeps for itself, whatever the panel asks for. */
const MIN_TERMINAL = 320

/** How wide the panel can be in a window of this width. */
export function panelWidthLimit(viewport: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, viewport - MIN_TERMINAL))
}

export function clampPanelWidth(width: number, viewport: number): number {
  return Math.max(MIN_WIDTH, Math.min(panelWidthLimit(viewport), Math.round(width)))
}

/**
 * Readable view of the whole conversation, with maths typeset.
 *
 * The terminal on the left is the real Claude Code interface and shows messages
 * exactly as they were written, `$…$` source included. This panel re-renders
 * the same text so the Markdown structure and the formulas are legible; it is a
 * reader, not a replacement for the terminal.
 */
export function MathPanel({
  update,
  width,
  onResize,
  onResizeEnd,
  onClose,
}: {
  update: LatexUpdate | null
  /** Pixels, or 0 to take the default share of the window. */
  width: number
  /** Called while dragging, with the width the pointer is asking for. */
  onResize(width: number): void
  /** Called once the drag ends, with the width to remember. */
  onResizeEnd(width: number): void
  onClose(): void
}) {
  const [copied, setCopied] = useState(false)

  const turns = useMemo(() => update?.turns ?? [], [update?.turns])
  // `source` is what the conversation actually says; `markdown` is that, made
  // safe to render — delimiters in the form `remark-math` reads, and no block
  // left open. Copying gives the source, without either adjustment.
  const source = useMemo(() => conversationMarkdown(turns), [turns])
  const markdown = useMemo(
    () => closeOpenBlocks(convertLatexDelimiters(source)),
    [source],
  )

  const copy = useCallback(async () => {
    if (!source) return
    try {
      await window.api.system.copyText(source)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      /* clipboard unavailable */
    }
  }, [markdown])

  const components = useMemo(
    () => ({
      // Links open in the system browser; the window must never navigate away.
      a({ href, children }: { href?: string; children?: React.ReactNode }) {
        return (
          <a
            href={href}
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault()
              if (href) void window.api.system.openExternal(href)
            }}
          >
            {children}
          </a>
        )
      },
      // Code stays verbatim: it is source, and a highlight theme would be a
      // second visual language in a panel meant for reading prose and maths.
      pre({ children }: { children?: React.ReactNode }) {
        return <pre className="math-pre">{children}</pre>
      },
    }),
    [],
  )

  /*
   * Dragging the panel's left edge.
   *
   * The pointer is captured for the duration, because the drag leaves the
   * handle immediately — it is five pixels wide. The width is measured from the
   * panel's own right edge rather than from the window, so anything the layout
   * puts on the right cannot shift the handle out from under the pointer.
   */
  const startResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const handle = event.currentTarget
      const panel = handle.parentElement
      if (!panel || event.button !== 0) return
      event.preventDefault()
      handle.setPointerCapture(event.pointerId)

      let asked = width
      const move = (e: PointerEvent): void => {
        const edge = panel.getBoundingClientRect().right
        asked = clampPanelWidth(edge - e.clientX, window.innerWidth)
        onResize(asked)
      }
      const end = (e: PointerEvent): void => {
        handle.releasePointerCapture(e.pointerId)
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', end)
        handle.removeEventListener('pointercancel', end)
        onResizeEnd(asked)
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', end)
      handle.addEventListener('pointercancel', end)
    },
    [width, onResize, onResizeEnd],
  )

  return (
    <aside
      className="math-panel"
      aria-label="Typeset conversation"
      style={width ? { width: `${width}px` } : undefined}
    >
      <div
        className="math-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize formulas panel"
        onPointerDown={startResize}
      />
      <header className="math-head">
        <span className="math-title">
          Formulas
          {update?.streaming && <span className="math-live"> ●</span>}
        </span>
        <span className="math-actions">
          <button
            type="button"
            className="btn-ghost math-btn"
            onClick={() => void copy()}
            disabled={!markdown}
          >
            {copied ? 'copied' : 'copy source'}
          </button>
          <button
            type="button"
            className="btn-ghost math-btn"
            onClick={onClose}
            aria-label="Hide panel"
          >
            ✕
          </button>
        </span>
      </header>

      <div className="math-body">
        {turns.length === 0 ? (
          <p className="math-empty">
            This session's conversation appears here with its Markdown and formulas typeset.
          </p>
        ) : (
          <div className="math-content">
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[[rehypeKatex, KATEX_OPTIONS]]}
              components={components}
            >
              {markdown}
            </ReactMarkdown>
          </div>
        )}
      </div>
    </aside>
  )
}
