/**
 * Re-anchors IME composition to where the user is actually typing.
 *
 * xterm.js draws in-progress composition (the pinyin, the kana, the candidate
 * underline) at the terminal's cursor cell, because that is the only position
 * it knows about. Claude Code is an Ink application that paints its own caret
 * and, once a session is under way, parks the real terminal cursor in the last
 * cell of the screen — so the composing text lands in the bottom-right corner
 * instead of in the prompt box. A real terminal behaves the same way; this
 * makes the app better than one.
 *
 * Two steps, and both are needed. The input box is located first — by its rules
 * where it has them, since ordinary output can start with the same `>` glyph —
 * and then the caret is read off the inverse-video cell the CLI paints. Falling
 * back to the end of the text inside the box covers the unfocused window, where
 * no caret is drawn at all.
 *
 * The intervention is deliberately narrow: it only moves the composition when
 * the terminal's own cursor is not already sitting exactly on that cell.
 */
import type { Terminal } from '@xterm/xterm'

/**
 * Claude Code's input row: optional indent, then its prompt glyph. Matching the
 * glyph rather than a row number means the anchor survives the CLI rearranging
 * its layout, and does nothing at all if the layout changes shape entirely.
 *
 * The glyph must be at the start of the row. Searching anywhere in the line
 * would mistake ordinary output for a prompt — `diff > file` and `a => b` both
 * contain a `>` but are not input rows.
 */
const PROMPT_ROW = /^\s*[>❯]/


/** Columns from the prompt glyph to where typed text begins (`❯ `). */
const TEXT_OFFSET = 2

export interface CellMetrics {
  /** Cell width in CSS pixels. */
  width: number
  /** Cell height in CSS pixels. */
  height: number
}

export interface ScreenMetrics {
  /** Rendered width of the terminal screen, in CSS pixels. */
  width: number
  /** Rendered height of the terminal screen, in CSS pixels. */
  height: number
}

/**
 * Derives the cell size from the rendered screen, which xterm sizes as
 * `cols x cellWidth` by `rows x cellHeight`.
 *
 * An earlier version recovered the cell width from where xterm had put the
 * helper textarea — `left / cursorX`. That works exactly once: the moment we
 * move the textarea, the next measurement reads our own value back as if it
 * were xterm's, so the column shrank on every composition update and the IME
 * drifted to the left edge. The screen geometry is immune to what we do to the
 * textarea and stays correct across font and zoom changes.
 */
export function measureCell(screen: ScreenMetrics, cols: number, rows: number): CellMetrics {
  const width = cols > 0 ? screen.width / cols : 0
  const height = rows > 0 ? screen.height / rows : 0
  return { width: width > 0 ? width : 8, height: height > 0 ? height : 17 }
}

/**
 * The column typed input begins at on `text`, or null when the line has no
 * prompt glyph. This is where the box is, not where the caret is — see
 * `typingEnd` for that.
 */
/**
 * A horizontal rule. Claude Code frames its input box with these, in every view
 * that has one — the startup screen, the session list and the conversation all
 * draw `rule / prompt / rule`.
 */
const RULE_ROW = /^\s*[─-]{6,}\s*$/

export function promptColumn(text: string): number | null {
  const match = PROMPT_ROW.exec(text)
  if (!match) return null
  // The glyph is the last character of the matched prefix (which may be indented).
  return match[0].length - 1 + TEXT_OFFSET
}

/** A row's text as it appears, without the padding xterm fills the line with. */
function rowText(term: Terminal, row: number): string {
  const line = term.buffer.active.getLine(row)
  return line ? line.translateToString(true) : ''
}

function isRuleRow(term: Terminal, row: number): boolean {
  return RULE_ROW.test(rowText(term, row))
}

/**
 * Where typing has got to inside the input box.
 *
 * Claude Code paints its own caret and leaves the terminal's cursor parked
 * elsewhere, so the caret cannot be read — it is inferred from the text: the
 * end of the prompt row, or of the row the text wrapped onto. Only a row that
 * filled every column can have wrapped, which is what stops the search from
 * wandering into whatever the CLI prints below the box — a hint line, a status
 * line — none of which is typed input.
 *
 * This is the fallback for when the CLI is not showing its caret at all. It
 * cannot tell typed text from the placeholder the CLI draws in an empty box,
 * which is exactly the mistake that put the composing text at the far end of
 * an empty input.
 */
function typingEnd(term: Terminal, row: number, startCol: number): { row: number; col: number } {
  let current = row
  // The prompt row carries the glyph, so its typed text starts after it; an
  // empty box therefore anchors just after the glyph, as it always did.
  let col = Math.max(startCol, rowText(term, current).length)

  while (col >= term.cols && !isRuleRow(term, current + 1)) {
    const next = rowText(term, current + 1)
    if (next === '') break
    current += 1
    col = next.length
  }

  return { row: current, col }
}

/** How many rows below the prompt the box is searched for the caret. */
const MAX_WRAP_ROWS = 8

/**
 * The cell Claude Code has put its caret on, or null when it is not showing
 * one — an unfocused window, or a view with no input.
 *
 * This is the exact answer, and the only one that survives the placeholder: an
 * empty box draws its hint *after* the caret, so anything derived from the text
 * alone lands past it. The CLI paints the caret as an inverse-video cell — a
 * space in the ordinary case, the character under it when editing in the middle
 * of a line — which is what makes it readable.
 */
function caretCell(term: Terminal, promptRow: number): { row: number; col: number } | null {
  const limit = promptRow + MAX_WRAP_ROWS
  for (let row = promptRow; row < limit; row += 1) {
    // The box ends at its bottom rule; nothing below that is input.
    if (row > promptRow && isRuleRow(term, row)) break
    const line = term.buffer.active.getLine(row)
    if (!line) continue
    for (let col = 0; col < term.cols; col += 1) {
      if (line.getCell(col)?.isInverse()) return { row, col }
    }
  }
  return null
}

/**
 * The cell the caret is at, as far as the text on screen can tell.
 *
 * Candidates are collected from anywhere in the viewport rather than from the
 * cursor row, because Claude Code parks its cursor elsewhere. A row framed by
 * horizontal rules wins, since that is unambiguously the input box; failing
 * that, the lowest candidate is used, which is the live prompt in practice.
 *
 * The rule check matters because ordinary output can start with the same glyph
 * — a quoted line in a reply, or a diff — and anchoring the IME to one of those
 * would put the composing text somewhere in the middle of the transcript.
 */
export function findPromptCell(term: Terminal): { row: number; col: number } | null {
  const buffer = term.buffer.active
  const first = buffer.viewportY
  const last = first + term.rows - 1

  let fallback: { row: number; col: number } | null = null
  for (let row = last; row >= first; row -= 1) {
    const start = promptColumn(rowText(term, row))
    if (start === null) continue

    const candidate = caretCell(term, row) ?? typingEnd(term, row, start)
    if (fallback === null) fallback = candidate

    if (isRuleRow(term, row - 1) || isRuleRow(term, row + 1)) return candidate
  }
  return fallback
}

/**
 * Positions the IME over the input row.
 *
 * Both elements have to move, and moving only the composition view — which is
 * the obvious thing to try — does nothing at all. What the operating system
 * actually draws (the pinyin, the candidate list) follows the *caret of the
 * focused element*, which is the helper textarea. xterm positions that textarea
 * from the composition view's bounding box, reading the box immediately after
 * setting it to the cursor, so every composition update re-anchors the textarea
 * to the cursor before our correction could land. The textarea is therefore
 * what has to be moved.
 *
 * Returns true when it moved them; false means xterm's own position was already
 * good (or no prompt row was found) and both were left alone.
 */
export function anchorIme(
  term: Terminal,
  screen: ScreenMetrics,
  textarea: HTMLTextAreaElement,
  view: HTMLElement,
): boolean {
  const buffer = term.buffer.active
  const target = findPromptCell(term)

  // A state we do not recognise — keep out of xterm's way.
  if (!target) return false

  // xterm places the composition at the terminal's cursor, so its own position
  // is right only when that cursor is already sitting on the caret cell.
  // Anywhere else on screen — including the corner Claude Code parks it in —
  // is not.
  if (buffer.cursorY === target.row && buffer.cursorX === target.col) return false

  const metrics = measureCell(screen, term.cols, term.rows)
  const left = `${target.col * metrics.width}px`
  const top = `${(target.row - buffer.viewportY) * metrics.height}px`

  textarea.style.left = left
  textarea.style.top = top
  view.style.left = left
  view.style.top = top
  return true
}
