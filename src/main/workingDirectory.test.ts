import { describe, expect, it } from 'vitest'
import { resolveDefaultCwd } from './workingDirectory'

const TEMP_EXE = 'C:\\Users\\Test\\AppData\\Local\\Temp\\3JrpAwgBVRiQwCFL6wVbF6xpQDM\\Claude Code Studio.exe'

describe('resolveDefaultCwd', () => {
  it('uses the portable executable’s own folder', () => {
    // The reported bug: the portable build runs from a temp extraction
    // directory, so process.cwd() was a path that changed every launch.
    expect(
      resolveDefaultCwd({
        portableDir: 'D:\\Tools\\ClaudeCodeStudio',
        isPackaged: true,
        exePath: TEMP_EXE,
        devCwd: 'C:\\dev\\project',
      }),
    ).toBe('D:\\Tools\\ClaudeCodeStudio')
  })

  it('never falls back to the temp extraction directory', () => {
    const resolved = resolveDefaultCwd({
      portableDir: 'D:\\Tools\\ClaudeCodeStudio',
      isPackaged: true,
      exePath: TEMP_EXE,
      devCwd: 'C:\\dev\\project',
    })
    expect(resolved).not.toContain('Temp')
    expect(resolved).not.toContain('3JrpAwgBVRiQwCFL6wVbF6xpQDM')
  })

  it('uses the install directory for an installed build', () => {
    expect(
      resolveDefaultCwd({
        isPackaged: true,
        exePath: 'C:\\Program Files\\Claude Code Studio\\Claude Code Studio.exe',
        devCwd: 'C:\\dev\\project',
      }),
    ).toBe('C:\\Program Files\\Claude Code Studio')
  })

  it('uses the working directory in development, where it is the project', () => {
    expect(
      resolveDefaultCwd({
        isPackaged: false,
        exePath: 'C:\\dev\\project\\node_modules\\electron\\dist\\electron.exe',
        devCwd: 'C:\\dev\\project',
      }),
    ).toBe('C:\\dev\\project')
  })

  it('prefers a portable directory over the install heuristic', () => {
    expect(
      resolveDefaultCwd({
        portableDir: 'D:\\Anywhere',
        isPackaged: true,
        exePath: 'C:\\Somewhere\\Else\\app.exe',
        devCwd: 'C:\\dev',
      }),
    ).toBe('D:\\Anywhere')
  })

  it('ignores an empty PORTABLE_EXECUTABLE_DIR', () => {
    // electron-builder only sets it for the portable target; an empty string
    // must not win over the packaged heuristic.
    expect(
      resolveDefaultCwd({
        portableDir: '',
        isPackaged: true,
        exePath: 'C:\\Program Files\\CCS\\app.exe',
        devCwd: 'C:\\dev',
      }),
    ).toBe('C:\\Program Files\\CCS')
  })
})
