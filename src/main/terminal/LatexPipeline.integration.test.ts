/**
 * End-to-end check of the LaTeX pipeline.
 *
 * Drives the real CLI through a pseudo-terminal exactly as the app does, then
 * confirms the maths panel's data source actually works: the session must write
 * a transcript (which it will not do if it inherits a parent session's
 * identity), and the assistant's LaTeX must survive into it unmodified.
 *
 * Run with `npm run test:integration`. Requires a working CLI and consumes API
 * usage.
 */
import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TerminalSession } from './TerminalSession'
import { AssistantTextTail } from './AssistantTextTail'
import { detectCli } from '../cliDetect'
import type { LatexUpdate } from '@shared/types'

const detection = await detectCli()
const available = detection.available
const cliPath = detection.path ?? 'claude'

if (!available) {
  console.warn('[integration] Claude CLI not found — these tests will be skipped.')
}

let scratch: string | null = null

afterAll(async () => {
  if (!scratch) return
  // Windows keeps the killed CLI's directory handle for a moment, so removal
  // can fail with EPERM. Retry briefly, then give up — a leftover temp
  // directory must not fail the suite.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      fs.rmSync(scratch, { recursive: true, force: true })
      return
    } catch {
      await new Promise((r) => setTimeout(r, 500))
    }
  }
})

describe.skipIf(!available)('LaTeX pipeline against the real CLI', () => {
  it('writes a transcript and preserves LaTeX through to the maths panel', async () => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ccstudio-latex-'))

    const session = new TerminalSession(
      'test',
      cliPath,
      { cwd: scratch, cols: 120, rows: 40 },
      { onData: () => {}, onExit: () => {} },
    )
    session.spawn([])

    const updates: LatexUpdate[] = []
    // The app's own reader, pointed at the real projects directory.
    const tail = new AssistantTextTail(scratch, (u) => updates.push(u), { pollMs: 250 })
    tail.start()

    try {
      // Wait for the TUI to settle before typing, otherwise the keystrokes race
      // the initial render.
      await new Promise((r) => setTimeout(r, 6000))

      // A prompt that cannot be answered without echoing the formula back.
      session.write('Repeat this back exactly, with no other text: ')
      session.write('The value is $\\int_0^1 x^2\\,dx = \\frac{1}{3}$')
      session.write('\r')

      // Poll until an assistant message lands in the transcript.
      const deadline = Date.now() + 150_000
      while (Date.now() < deadline && updates.length === 0) {
        await new Promise((r) => setTimeout(r, 1000))
      }

      expect(updates.length, 'no transcript reached the conversation view').toBeGreaterThan(0)

      const text = updates
        .flatMap((u) => u.turns)
        .map((turn) => turn.text)
        .join('\n')
      // The delimiters and the commands must survive byte-for-byte; if the CLI
      // mangled them, KaTeX would have nothing to typeset.
      expect(text).toContain('\\int_0^1')
      expect(text).toContain('\\frac{1}{3}')
      expect(text).toContain('$')
    } finally {
      tail.stop()
      session.kill()
    }
  })
})
