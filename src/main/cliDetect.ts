/**
 * Locating the `claude` executable.
 *
 * On Windows the npm shim `claude.cmd` is a batch file that forwards to a real
 * native `claude.exe`. We deliberately resolve the .exe and spawn it directly:
 * a pseudo-terminal needs to launch the process itself, and enabling a shell to
 * get through the shim would mean every argument passes through cmd.exe
 * quoting.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CliDetection } from '@shared/types'

const EXE = process.platform === 'win32' ? 'claude.exe' : 'claude'

/** Default npm global prefix locations, per platform. */
function npmGlobalBins(): string[] {
  const home = os.homedir()
  if (process.platform === 'win32') {
    return [
      path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'npm'),
      path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'npm'),
    ]
  }
  return [
    '/usr/local/bin',
    '/usr/bin',
    '/opt/homebrew/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
  ]
}

/** Candidate executable paths, most specific first. */
export function cliCandidates(configuredPath?: string): string[] {
  const out: string[] = []
  if (configuredPath && configuredPath.trim()) out.push(configuredPath.trim())
  if (process.env.CLAUDE_CODE_PATH) out.push(process.env.CLAUDE_CODE_PATH)

  for (const bin of npmGlobalBins()) {
    // The real binary nested inside the npm package...
    out.push(path.join(bin, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', EXE))
    // ...and the shim next to it, for users who installed elsewhere.
    out.push(path.join(bin, EXE))
  }
  return out
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

/** Runs `<cli> --version` and returns the trimmed output. */
export function probeVersion(cliPath: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(cliPath, ['--version'], { timeout: 15_000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(undefined)
      const v = String(stdout).trim()
      resolve(v || undefined)
    })
  })
}

/**
 * Resolve the CLI, verifying the winner actually executes. A path that exists
 * but fails to run (wrong architecture, quarantined, corrupt) is treated as
 * unavailable so the settings UI can surface it rather than failing later when
 * a terminal is opened.
 */
export async function detectCli(configuredPath?: string): Promise<CliDetection> {
  const searched = cliCandidates(configuredPath)
  for (const candidate of searched) {
    if (!isFile(candidate)) continue
    const version = await probeVersion(candidate)
    if (version) return { available: true, path: candidate, version, searched }
  }

  // Fall back to a PATH lookup, which covers a bare `claude` install.
  const onPath = await new Promise<string | undefined>((resolve) => {
    execFile(
      process.platform === 'win32' ? 'where' : 'which',
      ['claude'],
      { timeout: 10_000, windowsHide: true },
      (err, stdout) => resolve(err ? undefined : String(stdout).split(/\r?\n/)[0]?.trim()),
    )
  })
  if (onPath) {
    const version = await probeVersion(onPath)
    if (version) return { available: true, path: onPath, version, searched }
  }

  return {
    available: false,
    searched,
    error: 'Claude Code CLI not found. Install it with `npm i -g @anthropic-ai/claude-code`, or set the path manually.',
  }
}
