import { describe, expect, it } from 'vitest'
import { TerminalSession } from './TerminalSession'

describe('TerminalSession over a real pseudo-terminal', () => {
  /**
   * Non-ASCII has to survive ConPTY. This machine's console code page is a
   * Chinese one (936), so a decoding mistake here would garble every Chinese
   * reply in the terminal — and the answer is not obvious, because node-pty
   * exposes no encoding option on Windows and the code page is applied
   * underneath us.
   */
  it('round-trips UTF-8 output, including CJK', async () => {
    const session = new TerminalSession(
      'utf8-test',
      process.execPath,
      { cols: 80, rows: 24 },
      {
        onData: (data) => chunks.push(data),
        onExit: () => {},
      },
    )
    const chunks: string[] = []
    session.spawn(['-e', "process.stdout.write('中文测试 ok')"])

    await new Promise((resolve) => setTimeout(resolve, 2500))
    session.kill()

    const output = chunks.join('')
    expect(output).toContain('中文测试')
  })
})

/**
 * `buildEnv` guards a bug that is invisible until you look at the CLI's own
 * status line: if the app is launched from a shell that is itself inside a
 * Claude Code session, the child CLI inherits that session's identity markers,
 * decides it is a nested sub-session, and stops writing its transcript — which
 * is the file the maths panel reads.
 */
describe('TerminalSession.buildEnv', () => {
  const base = {
    PATH: '/usr/bin',
    HOME: '/home/test',
    ANTHROPIC_API_KEY: 'sk-secret',
    ANTHROPIC_BASE_URL: 'https://example.invalid',
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5',
    CLAUDECODE: '1',
    CLAUDE_CODE_CHILD_SESSION: '1',
    CLAUDE_CODE_SESSION_ID: 'parent-session',
    CLAUDE_CODE_ENTRYPOINT: 'cli',
    CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/sock',
    CLAUDE_CODE_MESSAGING_TOKEN: 'tok',
    CLAUDE_CODE_EXECPATH: '/usr/bin/claude',
    CLAUDE_AGENT_SDK_VERSION: '0.3.283',
    CLAUDE_PID: '1234',
    CLAUDE_CODE_SESSION_ATTENDED: '1',
    CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: '1',
    CLAUDE_CODE_EFFORT_LEVEL: 'max',
    CLAUDE_EFFORT: 'max',
    CI: 'true',
    CONTINUOUS_INTEGRATION: 'true',
  }

  it('drops every marker that identifies the parent session', () => {
    const env = TerminalSession.buildEnv(base)
    for (const key of [
      'CLAUDECODE',
      'CLAUDE_CODE_CHILD_SESSION',
      'CLAUDE_CODE_SESSION_ID',
      'CLAUDE_CODE_ENTRYPOINT',
      'CLAUDE_CODE_MESSAGING_SOCKET',
      'CLAUDE_CODE_MESSAGING_TOKEN',
      'CLAUDE_CODE_EXECPATH',
      'CLAUDE_AGENT_SDK_VERSION',
      'CLAUDE_PID',
      'CLAUDE_CODE_SESSION_ATTENDED',
      'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
    ]) {
      expect(env[key], `${key} should be stripped`).toBeUndefined()
    }
  })

  it('drops session-scoped effort overrides that would defeat /effort', () => {
    const env = TerminalSession.buildEnv(base)
    expect(env.CLAUDE_CODE_EFFORT_LEVEL).toBeUndefined()
    expect(env.CLAUDE_EFFORT).toBeUndefined()
  })

  it('keeps credentials and provider configuration', () => {
    const env = TerminalSession.buildEnv(base)
    expect(env.ANTHROPIC_API_KEY).toBe('sk-secret')
    expect(env.ANTHROPIC_BASE_URL).toBe('https://example.invalid')
    expect(env.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe('claude-opus-5')
    expect(env.PATH).toBe('/usr/bin')
    expect(env.HOME).toBe('/home/test')
  })

  it('drops CI markers, which would suppress colour and interactivity', () => {
    const env = TerminalSession.buildEnv(base)
    expect(env.CI).toBeUndefined()
    expect(env.CONTINUOUS_INTEGRATION).toBeUndefined()
  })

  it('declares a terminal so the CLI chooses its interactive UI', () => {
    const env = TerminalSession.buildEnv(base)
    expect(env.TERM).toBe('xterm-256color')
    expect(env.COLORTERM).toBe('truecolor')
  })

  it('overrides an inherited TERM rather than trusting it', () => {
    const env = TerminalSession.buildEnv({ ...base, TERM: 'dumb' })
    expect(env.TERM).toBe('xterm-256color')
  })

  it('leaves unrelated variables untouched', () => {
    const env = TerminalSession.buildEnv({ ...base, MY_VAR: 'keep me' })
    expect(env.MY_VAR).toBe('keep me')
  })
})
