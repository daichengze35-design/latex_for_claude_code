/**
 * What does Claude Code's TUI look like when the terminal is short?
 *
 * The plan is to render the conversation ourselves and keep the real terminal
 * only for the input box and status line. That only works if the CLI lays out
 * sensibly in a handful of rows, so this measures it rather than assuming.
 *
 *   node scripts/probe-short-terminal.mjs [rows] [cols]
 */
import { spawn } from 'node:child_process'
import readline from 'node:readline'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const pty = require('node-pty')

const ROWS = Number(process.argv[2] ?? 10)
const COLS = Number(process.argv[3] ?? 100)

const CLI = [
  process.env.CLAUDE_CODE_PATH,
  path.join(os.homedir(), 'AppData', 'Roaming', 'npm', 'node_modules',
    '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
].filter(Boolean).find((p) => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}) ?? 'claude'

const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
for (const key of Object.keys(env)) {
  if (/^CLAUDE/i.test(key) || key === 'CI' || key === 'CONTINUOUS_INTEGRATION') delete env[key]
}

const term = pty.spawn(CLI, [], {
  name: 'xterm-256color',
  cols: COLS,
  rows: ROWS,
  cwd: os.homedir(),
  env,
})

let raw = ''
term.onData((d) => {
  raw += d
})

setTimeout(() => {
  term.kill()

  // Reconstruct the visible screen well enough to read it: honour the cursor
  // positioning the TUI uses, ignoring colour and the rest.
  const screen = Array.from({ length: ROWS }, () => Array(COLS).fill(' '))
  let x = 0
  let y = 0
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch === '\u001b') {
      const rest = raw.slice(i)
      const csi = /^\u001b\[([0-9;?]*)([A-Za-z])/.exec(rest)
      if (csi) {
        const [, args, cmd] = csi
        const nums = args.split(';').filter(Boolean).map(Number)
        if (cmd === 'H' || cmd === 'f') {
          y = (nums[0] ?? 1) - 1
          x = (nums[1] ?? 1) - 1
        } else if (cmd === 'A') y = Math.max(0, y - (nums[0] ?? 1))
        else if (cmd === 'B') y = Math.min(ROWS - 1, y + (nums[0] ?? 1))
        else if (cmd === 'C') x = Math.min(COLS - 1, x + (nums[0] ?? 1))
        else if (cmd === 'D') x = Math.max(0, x - (nums[0] ?? 1))
        else if (cmd === 'J' && (nums[0] ?? 0) === 2) {
          for (const row of screen) row.fill(' ')
        }
        i += csi[0].length - 1
        continue
      }
      const osc = /^\u001b\][^\u0007]*\u0007/.exec(rest)
      if (osc) {
        i += osc[0].length - 1
        continue
      }
      i += 1
      continue
    }
    if (ch === '\n') {
      y = Math.min(ROWS - 1, y + 1)
      continue
    }
    if (ch === '\r') {
      x = 0
      continue
    }
    if (ch < ' ') continue
    if (screen[y] && x < COLS) screen[y][x] = ch
    x += 1
    if (x >= COLS) x = COLS - 1
  }

  const bar = '─'.repeat(COLS)
  console.log(`terminal: ${COLS}x${ROWS}`)
  console.log(bar)
  screen.forEach((row, i) => {
    const line = row.join('').replace(/\s+$/, '')
    console.log(String(i).padStart(2, ' ') + ' │' + line)
  })
  console.log(bar)
  process.exit(0)
}, 12000)
