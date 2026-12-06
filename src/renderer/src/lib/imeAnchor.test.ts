import { describe, expect, it } from 'vitest'
import { anchorIme, findPromptCell, measureCell, promptColumn } from './imeAnchor'
import type { Terminal } from '@xterm/xterm'

/** Cell size the fixtures below are built from. */
const CELL_W = 8.203
const CELL_H = 19
const COLS = 128
const ROWS = 35

/** Minimal stand-in for the parts of xterm's buffer this module reads. */
function fakeTerm(
  lines: string[],
  opts: {
    cursorY?: number
    cursorX?: number
    viewportY?: number
    rows?: number
    cols?: number
    /** Cells the CLI has painted its caret on, as `row:col`. */
    inverse?: string[]
  } = {},
): Terminal {
  const { cursorY = 0, cursorX = 0, viewportY = 0, rows = lines.length, cols = COLS } = opts
  const inverse = new Set(opts.inverse ?? [])
  return {
    rows,
    cols,
    buffer: {
      active: {
        cursorX,
        cursorY,
        viewportY,
        getLine: (y: number) => {
          const text = lines[y]
          if (text === undefined) return undefined
          return {
            translateToString: (trim?: boolean) => (trim ? text.trimEnd() : text),
            getCell: (x: number) => ({ isInverse: () => inverse.has(`${y}:${x}`) }),
          }
        },
      },
    },
  } as unknown as Terminal
}

function fakeView(): HTMLElement {
  return { style: { left: '', top: '' } } as unknown as HTMLElement
}

/** A textarea positioned the way xterm positions it: at the cursor cell. */
function xtermTextarea(cursorX: number): {
  offsetWidth: number
  offsetHeight: number
  style: { left: string; top: string }
} {
  return {
    offsetWidth: 28,
    offsetHeight: CELL_H,
    style: { left: `${cursorX * CELL_W}px`, top: '0px' },
  }
}

/**
 * The screen element xterm sizes to `cols x rows`. Always derived from the
 * terminal under test so the two can never disagree — a mismatch silently
 * corrupts the cell size and makes assertions meaningless.
 */
function screenFor(term: Terminal): { width: number; height: number } {
  return { width: term.cols * CELL_W, height: term.rows * CELL_H }
}

describe('promptColumn', () => {
  it('finds where input starts after the Claude Code prompt glyph', () => {
    expect(promptColumn('❯ describe a task')).toBe(2)
  })

  it('handles the ASCII prompt glyph', () => {
    expect(promptColumn('> hello')).toBe(2)
  })

  it('handles an indented prompt', () => {
    expect(promptColumn('  ❯ hi')).toBe(4)
  })

  it('returns null for a line with no prompt glyph', () => {
    expect(promptColumn('just some output')).toBeNull()
    expect(promptColumn('')).toBeNull()
  })

  it('is not fooled by output that merely contains a > character', () => {
    expect(promptColumn('diff > file')).toBeNull()
    expect(promptColumn('a => b')).toBeNull()
    expect(promptColumn('  printf("x > y")')).toBeNull()
  })
})

describe('findPromptCell', () => {
  it('finds the prompt row and its input column', () => {
    expect(findPromptCell(fakeTerm(['', 'output above', '', '❯ ', '', '']))).toEqual({
      row: 3,
      col: 2,
    })
  })

  it('scans the whole viewport, not just the cursor row', () => {
    // Claude Code parks its cursor far from the prompt.
    const lines = ['❯ hi', ...Array.from({ length: 20 }, () => ''), 'status line']
    // "hi" is typed, so the caret is after it rather than just after the glyph.
    expect(findPromptCell(fakeTerm(lines, { cursorY: 21 }))).toEqual({ row: 0, col: 4 })
  })

  it('puts the caret after what has been typed, not at the start of the box', () => {
    // The composition used to be parked at a fixed column just after the glyph,
    // which is the top-left of the box: nothing like where the caret is once
    // anything has been typed.
    expect(findPromptCell(fakeTerm(['❯ describe a task']))).toEqual({ row: 0, col: 17 })
  })

  it('follows the text onto the row it wrapped onto', () => {
    const full = '❯ ' + 'x'.repeat(COLS - 2)
    const lines = [full, 'wrapped onto a second row', '', '']
    expect(findPromptCell(fakeTerm(lines))).toEqual({ row: 1, col: 25 })
  })

  it('does not run past the bottom rule into the hint line', () => {
    // The hint line is under the box and looks like text that could have
    // wrapped. The rule between them is what stops the caret landing in it.
    const full = '❯ ' + 'x'.repeat(COLS - 2)
    const lines = [full, '─'.repeat(30), '  ? for shortcuts', '']
    expect(findPromptCell(fakeTerm(lines))).toEqual({ row: 0, col: COLS })
  })

  it('anchors after the glyph when nothing has been typed yet', () => {
    expect(findPromptCell(fakeTerm(['❯ ', '', '']))).toEqual({ row: 0, col: 2 })
  })

  it('follows the caret the CLI paints, not the text after it', () => {
    // An empty box draws its placeholder after the caret. Going by the text
    // alone anchors past it — the reported bug, where the pinyin appeared at
    // the far end of an empty input box.
    const line = '❯ describe a task for a new session'
    expect(findPromptCell(fakeTerm([line]))).toEqual({ row: 0, col: line.length })
    expect(findPromptCell(fakeTerm([line], { inverse: ['0:2'] }))).toEqual({ row: 0, col: 2 })
  })

  it('reads the caret from the row the input wrapped onto', () => {
    const full = '❯ ' + 'x'.repeat(COLS - 2)
    const lines = [full, 'wrapped onto a second row', '', '']
    expect(findPromptCell(fakeTerm(lines, { inverse: ['1:5'] }))).toEqual({ row: 1, col: 5 })
  })

  it('ignores a highlighted cell outside the input box', () => {
    // The box ends at its bottom rule; a highlighted row below it — a list
    // entry, a status line — is not the caret.
    const lines = ['❯ ', '─'.repeat(30), '  ? for shortcuts', '']
    expect(findPromptCell(fakeTerm(lines, { inverse: ['2:4'] }))).toEqual({ row: 0, col: 2 })
  })

  it('prefers the lowest matching row when several exist', () => {
    expect(findPromptCell(fakeTerm(['❯ old', '', '❯ live']))?.row).toBe(2)
  })

  it('returns null when no prompt is on screen', () => {
    expect(findPromptCell(fakeTerm(['just', 'some', 'output']))).toBeNull()
  })

  it('prefers a prompt framed by horizontal rules over a quoted line', () => {
    // A reply can quote a line starting with the same glyph. The real input box
    // is the one bounded by rules, and anchoring to the quote would drop the
    // composing text into the middle of the transcript.
    const lines = [
      'Here is how to do it:',
      '> git rebase --onto main',
      '  ...',
      '─'.repeat(30),
      '❯ ',
      '─'.repeat(30),
      '  ⏵⏵ auto mode on',
    ]
    expect(findPromptCell(fakeTerm(lines, { cursorY: 6 }))).toEqual({ row: 4, col: 2 })
  })

  it('prefers the lower of two rule-framed prompts', () => {
    // The startup view and the conversation view can both be on screen after a
    // session starts; the live one is the lower.
    const lines = ['─'.repeat(30), '❯ old', '─'.repeat(30), '', '─'.repeat(30), '❯ live', '─'.repeat(30)]
    expect(findPromptCell(fakeTerm(lines, { cursorY: 7 }))?.row).toBe(5)
  })

  it('falls back to the lowest candidate when nothing is framed by rules', () => {
    expect(findPromptCell(fakeTerm(['> quoted', '', '> another']))?.row).toBe(2)
  })

  it('only looks within the viewport', () => {
    const lines = ['❯ scrolled away', '', '', '', '', 'output', '']
    expect(findPromptCell(fakeTerm(lines, { cursorY: 6, viewportY: 5, rows: 2 }))).toBeNull()
  })
})

describe('measureCell', () => {
  it('divides the rendered screen by the terminal grid', () => {
    const cell = measureCell({ width: COLS * CELL_W, height: ROWS * CELL_H }, COLS, ROWS)
    expect(cell.width).toBeCloseTo(CELL_W, 3)
    expect(cell.height).toBeCloseTo(CELL_H, 3)
  })

  it('is unaffected by anything we do to the textarea', () => {
    // The earlier implementation read the cell width back out of the textarea's
    // own position, so moving the textarea corrupted the next measurement and
    // the IME crept leftwards on every composition update.
    expect(measureCell({ width: COLS * CELL_W, height: ROWS * CELL_H }, COLS, ROWS)).toEqual(measureCell({ width: COLS * CELL_W, height: ROWS * CELL_H }, COLS, ROWS))
  })

  it('falls back to sane values for a degenerate grid', () => {
    const cell = measureCell({ width: 0, height: 0 }, 0, 0)
    expect(cell.width).toBeGreaterThan(0)
    expect(cell.height).toBeGreaterThan(0)
  })
})

describe('anchorIme', () => {
  it('leaves the IME alone while the cursor is on the prompt row', () => {
    const term = fakeTerm(['❯ ', '', ''], { cursorY: 0, cursorX: 2 })
    const view = fakeView()
    const ta = xtermTextarea(2)
    const before = ta.style.left

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(false)
    expect(view.style.left).toBe('')
    expect(ta.style.left).toBe(before)
  })

  it('still corrects the IME when the cursor is only a row or two away', () => {
    // Regression: Claude Code parks its cursor two rows below the prompt, in
    // the status line. An earlier version treated "a couple of rows away" as
    // close enough and skipped the correction, so nothing ever moved.
    const lines = ['', '', '❯ ', '', '  auto mode on', '']
    const term = fakeTerm(lines, { cursorY: 4, cursorX: 40 })
    const view = fakeView()
    const ta = xtermTextarea(40)

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(true)
    expect(ta.style.top).toBe(`${2 * CELL_H}px`)
  })

  it('moves both the textarea and the composition view', () => {
    // The textarea is what the OS draws the pinyin against; moving only the
    // composition view — the obvious thing to try — changes nothing visible.
    const lines = ['❯ ', '', ...Array.from({ length: 30 }, () => ''), '']
    const term = fakeTerm(lines, { cursorY: 33, cursorX: 127 })
    const view = fakeView()
    const ta = xtermTextarea(127)

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(true)
    expect(ta.style.left).toBe(`${2 * CELL_W}px`)
    expect(ta.style.top).toBe('0px')
    expect(view.style.left).toBe(`${2 * CELL_W}px`)
    expect(view.style.top).toBe('0px')
  })

  it('places the IME at the caret, not at the top-left of the box', () => {
    // The reported symptom: with anything typed, the composition appeared at
    // the start of the input box while the caret was further along the row.
    const term = fakeTerm(['❯ 解释高斯积分', '', ''], { cursorY: 2, cursorX: 127 })
    const view = fakeView()
    const ta = xtermTextarea(127)

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(true)
    expect(ta.style.left).toBe(`${8 * CELL_W}px`)
    expect(view.style.left).toBe(`${8 * CELL_W}px`)
  })

  it('puts the IME at the caret even when the box shows a placeholder', () => {
    const term = fakeTerm(['❯ describe a task for a new session', '', ''], {
      cursorY: 2,
      cursorX: 127,
      inverse: ['0:2'],
    })
    const view = fakeView()
    const ta = xtermTextarea(127)

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(true)
    expect(ta.style.left).toBe(`${2 * CELL_W}px`)
    expect(view.style.left).toBe(`${2 * CELL_W}px`)
  })

  it('places the IME on the right row for a prompt lower down', () => {
    const lines = Array.from({ length: 35 }, (_, i) => (i === 30 ? '❯ ' : ''))
    const term = fakeTerm(lines, { cursorY: 34, cursorX: 127 })
    const view = fakeView()
    const ta = xtermTextarea(127)

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(true)
    expect(ta.style.top).toBe(`${30 * CELL_H}px`)
  })

  it('accounts for a scrolled viewport', () => {
    const lines = Array.from({ length: 40 }, (_, i) => (i === 20 ? '❯ ' : ''))
    const term = fakeTerm(lines, { cursorY: 38, cursorX: 127, viewportY: 10, rows: 30 })
    const view = fakeView()
    const ta = xtermTextarea(127)

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(true)
    // Row 20 is 10 rows below the top of the viewport.
    expect(ta.style.top).toBe(`${10 * CELL_H}px`)
  })

  it('does nothing when no prompt row is on screen', () => {
    const term = fakeTerm(['banner', '', ''], { cursorY: 2, cursorX: 5 })
    const view = fakeView()
    const ta = xtermTextarea(5)
    const before = ta.style.left

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(false)
    expect(ta.style.left).toBe(before)
    expect(view.style.left).toBe('')
  })

  it('does not throw on a buffer that has not been written yet', () => {
    const term = {
      rows: 10,
      cols: 80,
      buffer: { active: { cursorX: 0, cursorY: 0, viewportY: 0, getLine: () => undefined } },
    }
    expect(() =>
      anchorIme(term as unknown as Terminal, screenFor(term as unknown as Terminal), xtermTextarea(0) as never, fakeView()),
    ).not.toThrow()
  })

  it('is stable across repeated applications', () => {
    // Guards the drift bug: each pass fed its own output back in as input, so
    // the column shrank every time the composition updated.
    const lines = Array.from({ length: 35 }, (_, i) => (i === 32 ? '❯ ' : ''))
    const term = fakeTerm(lines, { cursorY: 34, cursorX: 127 })
    const view = fakeView()
    const ta = xtermTextarea(127)

    const positions: string[] = []
    for (let i = 0; i < 5; i += 1) {
      anchorIme(term, screenFor(term), ta as never, view)
      positions.push(ta.style.left)
    }
    expect(new Set(positions).size).toBe(1)
  })
})

describe('regression: the parked-cursor state from the bug report', () => {
  it('moves the IME out of the bottom-right corner into the input box', () => {
    // Reproduces the reported screen: banner at the top, the agents list, the
    // prompt on row 32, and the cursor parked in the last cell.
    const rows = 35
    const lines = Array.from({ length: rows }, (_, i) => {
      if (i === 1) return ' ▐▛███▛█   Claude Code v2.1.283'
      if (i === 32) return '❯ '
      if (i === 34) return '  ⏵⏵ auto mode on (shift+tab to cycle)'
      return ''
    })
    const term = fakeTerm(lines, { cursorY: 34, cursorX: 127 })
    const view = fakeView()
    const ta = xtermTextarea(127)

    expect(anchorIme(term, screenFor(term), ta as never, view)).toBe(true)

    const col = Number.parseFloat(ta.style.left) / CELL_W
    const row = Number.parseFloat(ta.style.top) / CELL_H
    // xterm would have left it at column 127, row 34 — the far corner.
    expect(col).toBe(2)
    expect(row).toBe(32)
  })
})
