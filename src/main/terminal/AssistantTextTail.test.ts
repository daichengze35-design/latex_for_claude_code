import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AssistantTextTail } from './AssistantTextTail'
import type { LatexUpdate } from '@shared/types'

const CWD = 'C:\\Users\\Test\\proj'
const SESSION = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
/** A session that also ran in this working directory. */
const OTHER = 'ffffffff-0000-1111-2222-333333333333'

let root: string
let projectDir: string
let file: string

/** Records are written the way the CLI writes them: compact, one per line. */
const rec = (o: object): string => `${JSON.stringify(o)}\n`

function user(text: string): string {
  return rec({
    type: 'user',
    cwd: CWD,
    sessionId: SESSION,
    timestamp: '2026-01-01T10:00:00.000Z',
    message: { role: 'user', content: text },
  })
}

function assistant(id: string, blocks: unknown[]): string {
  return rec({
    type: 'assistant',
    sessionId: SESSION,
    timestamp: '2026-01-01T10:00:01.000Z',
    message: { id, role: 'assistant', content: blocks },
  })
}

/** A tool call, recorded inside the assistant message that asked for it. */
function toolUse(name = 'Read'): { type: 'tool_use'; name: string; input: object } {
  return { type: 'tool_use', name, input: {} }
}

/** A tool result, which the CLI also types `user`. */
function toolResult(content = 'ok'): string {
  return rec({
    type: 'user',
    sessionId: SESSION,
    timestamp: '2026-01-01T10:00:02.000Z',
    message: { role: 'user', content: [{ type: 'tool_result', content }] },
  })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tail-'))
  // The directory name deliberately does not match the encoded cwd: sessions
  // are matched on the `cwd` recorded inside the file.
  projectDir = path.join(root, 'some-other-encoding')
  fs.mkdirSync(projectDir, { recursive: true })
  file = path.join(projectDir, `${SESSION}.jsonl`)
  fs.writeFileSync(file, user('hi'), 'utf8')
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

/**
 * Builds a tail over the fixture directory.
 *
 * `startedAt` defaults to just before the fixture transcript was written, which
 * is the order a real session produces: the terminal starts, then the CLI
 * writes its first record. Tests that are *about* that window set it
 * themselves — see the "transcript window" block.
 */
function make(startedAt = Date.now() - 10_000): { updates: LatexUpdate[]; tail: AssistantTextTail } {
  const updates: LatexUpdate[] = []
  return {
    updates,
    tail: new AssistantTextTail(CWD, (u) => updates.push(u), {
      pollMs: 10_000,
      root,
      startedAt,
    }),
  }
}

/** Pushes a file's modification time into the past. */
function age(file: string, msAgo: number): void {
  const t = new Date(Date.now() - msAgo)
  fs.utimesSync(file, t, t)
}

/** The turns of the most recent emission. */
const lastTurns = (updates: LatexUpdate[]) => updates.at(-1)?.turns ?? []

describe('AssistantTextTail', () => {
  it('finds the session file by the cwd recorded inside it', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'hello' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('hello')
  })

  it('reads records written with spaces after the colons', () => {
    // Regression: the cheap pre-parse filter used to require `"type":"user"`,
    // so any producer that pretty-printed was dropped silently.
    const { updates, tail } = make()
    const spaced = JSON.stringify(
      {
        type: 'assistant',
        sessionId: SESSION,
        message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'spaced out' }] },
      },
      null,
      2,
    ).replace(/\n\s*/g, ' ')
    fs.appendFileSync(file, `${spaced}\n`, 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('spaced out')
  })

  it('keeps LaTeX source intact, backslashes and all', () => {
    const { updates, tail } = make()
    const latex = 'The value is $\\int_0^1 x^2\\,dx = \\frac{1}{3}$.'
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: latex }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe(latex)
  })

  it('preserves CJK rather than mangling it', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: '麦克斯韦方程组' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('麦克斯韦方程组')
  })

  it('accumulates the several records that make up one message', () => {
    const { updates, tail } = make()
    // The CLI writes one record per content block under a shared message id.
    fs.appendFileSync(file, assistant('m1', [{ type: 'thinking', thinking: 'hmm' }]), 'utf8')
    tail.poll()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'part one ' }]), 'utf8')
    tail.poll()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'part two' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('part one part two')
  })

  it('shows what a turn ends up saying, not the commentary along the way', () => {
    // One turn spans several message ids when a tool runs in between: the model
    // is called again, and what it writes then is its answer to the prompt that
    // opened the turn. What came before it was the narration of the work, which
    // the terminal shows in full and the panel deliberately does not.
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'let me check' }]), 'utf8')
    tail.poll()
    fs.appendFileSync(file, toolResult(), 'utf8')
    tail.poll()
    fs.appendFileSync(file, assistant('m2', [{ type: 'text', text: 'here it is' }]), 'utf8')
    tail.poll()
    const turns = lastTurns(updates)
    expect(turns).toHaveLength(2) // the prompt, then one assistant turn
    expect(turns[1].text).toBe('here it is')
  })

  it('keeps the whole conversation, not just the newest turn', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, user('first question'), 'utf8')
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'first answer' }]), 'utf8')
    tail.poll()
    fs.appendFileSync(file, user('second question'), 'utf8')
    fs.appendFileSync(file, assistant('m2', [{ type: 'text', text: 'second answer' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).map((t) => [t.role, t.text])).toEqual([
      ['user', 'hi'], // written by beforeEach
      ['user', 'first question'],
      ['assistant', 'first answer'],
      ['user', 'second question'],
      ['assistant', 'second answer'],
    ])
  })

  it('opens a turn for the user prompt itself', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, user('what is $x^2$?'), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)).toMatchObject({ role: 'user', text: 'what is $x^2$?' })
  })

  it('ignores thinking and tool_use blocks', () => {
    const { updates, tail } = make()
    fs.appendFileSync(
      file,
      assistant('m1', [
        { type: 'thinking', thinking: 'internal' },
        { type: 'tool_use', id: 't1', name: 'Bash', input: {} },
      ]),
      'utf8',
    )
    tail.poll()
    // Only the prompt from beforeEach.
    expect(lastTurns(updates)).toHaveLength(1)
  })

  it('shows nothing for a turn that never got past its tools', () => {
    // Interrupted mid-tool, or abandoned: whatever the model said before
    // calling the tool was commentary, and the panel keeps to the answer. The
    // prompt stays — that is the user's own words.
    const { updates, tail } = make()
    fs.appendFileSync(
      file,
      assistant('m1', [
        { type: 'thinking', thinking: 'hmm' },
        { type: 'text', text: 'let me look at that file' },
        toolUse(),
      ]),
      'utf8',
    )
    tail.poll()
    expect(lastTurns(updates).map((t) => t.role)).toEqual(['user'])
  })

  it('clears the commentary when the tool call arrives in a later record', () => {
    // The CLI writes one record per content block, so the text can land before
    // the call that makes it commentary.
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'let me look' }]), 'utf8')
    tail.poll()
    fs.appendFileSync(file, assistant('m1', [toolUse()]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).map((t) => t.role)).toEqual(['user'])
  })

  it('ignores tool results, which are typed `user` too', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'running it' }]), 'utf8')
    fs.appendFileSync(file, toolResult('command output'), 'utf8')
    tail.poll()
    expect(lastTurns(updates).map((t) => t.role)).toEqual(['user', 'assistant'])
  })

  it('ignores the bookkeeping records the CLI writes as `user`', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'the answer' }]), 'utf8')
    for (const text of [
      '[Request interrupted by user]',
      '[Request interrupted by user for tool use]',
      '<local-command-stdout>Cancelled</local-command-stdout>',
      '<command-name>/model</command-name>',
      '<local-command-caveat>Caveat: The messages below were generated by the user',
      '<task-notification>\n<task-id>x</task-id>',
      '<ide_opened_file>The user opened the file foo.ts</ide_opened_file>',
      '<system-reminder>\nYour previous response was interrupted',
      '[Image: source: /tmp/claude/shot.png]',
      '[Image: original 2174x1370, displayed at 2000x1260. Multiply coordinates by 1.09]',
    ]) {
      fs.appendFileSync(file, user(text), 'utf8')
    }
    tail.poll()
    expect(lastTurns(updates)).toHaveLength(2) // the beforeEach prompt, then one reply
    expect(lastTurns(updates)[1].text).toBe('the answer')
  })

  it('does not mistake output that merely starts with a bracket for the CLI', () => {
    // The filter is a list of known records, not "starts with [", because a
    // real prompt can legitimately begin with either character.
    const { updates, tail } = make()
    fs.appendFileSync(file, user('[TODO] fix the parser'), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('[TODO] fix the parser')
  })

  it('strips the CLI image label so the prompt reads as it was typed', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, user('[Image #1]这个公式对吗'), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('这个公式对吗')
  })

  it('strips several image labels in a row', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, user('[Image #8] [Image #9] 先确认立场归属'), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('先确认立场归属')
  })

  it('drops a prompt that was nothing but an image', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, user('[Image #3]'), 'utf8')
    tail.poll()
    // Only the prompt from beforeEach — an image-only prompt leaves no text.
    expect(lastTurns(updates)).toHaveLength(1)
  })

  it('does not leak subagent turns into the main transcript', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'main' }]), 'utf8')
    tail.poll()
    fs.appendFileSync(
      file,
      rec({
        type: 'assistant',
        sessionId: SESSION,
        isSidechain: true,
        message: { id: 'sub', role: 'assistant', content: [{ type: 'text', text: 'subagent' }] },
      }),
      'utf8',
    )
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('main')
  })

  it('stamps each turn with the time its record was written', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, user('when?'), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.at).toBe(Date.parse('2026-01-01T10:00:00.000Z'))
  })

  it('picks up only the newly appended bytes on each poll', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'aaa' }]), 'utf8')
    tail.poll()
    const afterFirst = updates.length
    tail.poll()
    expect(updates).toHaveLength(afterFirst)
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'bbb' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('aaabbb')
  })

  it('emits nothing for a directory with no matching session', () => {
    const updates: LatexUpdate[] = []
    const tail = new AssistantTextTail('C:\\Users\\Nobody', (u) => updates.push(u), {
      pollMs: 10_000,
      root,
    })
    tail.poll()
    expect(updates).toHaveLength(0)
  })

  it('reads a partial trailing line only once it is complete', () => {
    const { updates, tail } = make()
    const whole = assistant('m1', [{ type: 'text', text: 'complete' }])
    fs.appendFileSync(file, whole.slice(0, whole.length - 3), 'utf8')
    tail.poll()
    expect(lastTurns(updates)).toHaveLength(1) // only the beforeEach prompt
    fs.appendFileSync(file, whole.slice(whole.length - 3), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('complete')
  })
})

describe('AssistantTextTail session discovery', () => {
  it('finds the session even when a metadata file sorts first in the directory', () => {
    // The reported bug. A project directory also collects metadata files — the
    // CLI's session titles, which record no `cwd` and hold no conversation.
    // Sampling one of those made the whole directory look unrelated, and the
    // panel came up empty on a session that was running perfectly well.
    //
    // The stub is named so that it sorts first, which is the sample a plain
    // "first .jsonl in the directory" would take, while the session file stays
    // the most recently written so that is what the tail settles on.
    const stub = path.join(projectDir, '0-titles.jsonl')
    fs.writeFileSync(
      stub,
      rec({ type: 'ai-title', aiTitle: 'greeting', sessionId: SESSION }) +
        rec({ type: 'agent-name', agentName: 'greeting', sessionId: SESSION }),
      'utf8',
    )
    const past = new Date(Date.now() - 3_600_000)
    fs.utimesSync(stub, past, past)

    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'still found' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('still found')
  })

  it('ignores transcripts left behind by earlier sessions', () => {
    // The reported bug. A working directory keeps one transcript per session
    // that has ever run there, and the panel read whichever had been written
    // most recently — so it showed an older conversation while the terminal in
    // front of the user ran a different one.
    const other = path.join(projectDir, `${OTHER}.jsonl`)
    fs.writeFileSync(
      other,
      user('a different question') + assistant('m9', [{ type: 'text', text: 'not ours' }]),
      'utf8',
    )
    age(other, 3_600_000)
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'ours' }]), 'utf8')

    const { updates, tail } = make()
    tail.poll()
    expect(lastTurns(updates).map((t) => t.text)).toEqual(['hi', 'ours'])
  })

  it('shows nothing until this session writes its transcript', () => {
    // The CLI writes no transcript until the first message is sent, so for the
    // opening seconds of a session there is nothing of ours on disk. Showing
    // another session's conversation in that gap is what was reported.
    const other = path.join(projectDir, `${OTHER}.jsonl`)
    fs.writeFileSync(
      other,
      user('elsewhere') + assistant('m9', [{ type: 'text', text: 'not ours' }]),
      'utf8',
    )
    age(other, 3_600_000)
    fs.rmSync(file) // ours has not been written yet

    const { updates, tail } = make()
    tail.poll()
    expect(updates).toHaveLength(0)

    fs.writeFileSync(file, user('mine') + assistant('m1', [{ type: 'text', text: 'ours' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).map((t) => t.text)).toEqual(['mine', 'ours'])
  })

  it('keeps up with this session as it grows', () => {
    // The reported symptom: the panel showed one exchange and stopped. It has
    // to follow the conversation for as long as the session runs.
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'first' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).map((t) => t.text)).toEqual(['hi', 'first'])

    fs.appendFileSync(file, user('a second question'), 'utf8')
    fs.appendFileSync(file, assistant('m2', [{ type: 'text', text: 'a second answer' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).map((t) => t.text)).toEqual([
      'hi',
      'first',
      'a second question',
      'a second answer',
    ])
  })

  it('KNOWN LIMITATION: a session writing later takes the panel over', () => {
    // Recorded rather than endorsed. In a directory where a background agent or
    // a second window writes while this terminal is idle, that writer becomes
    // the newest transcript and the panel follows it until this session is
    // written to again. Distinguishing them needs the CLI to say which session
    // it is actually running, which it does not do.
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'ours' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).map((t) => t.text)).toEqual(['hi', 'ours'])

    const agent = path.join(projectDir, `${OTHER}.jsonl`)
    fs.writeFileSync(
      agent,
      user('agent work') + assistant('m9', [{ type: 'text', text: 'agent' }]),
      'utf8',
    )
    tail.poll()
    expect(lastTurns(updates).map((t) => t.text)).toEqual(['agent work', 'agent'])
  })
})

describe('AssistantTextTail transcript window', () => {
  it('picks up a conversation that was resumed and written to again', () => {
    // Resuming appends to a transcript that already exists, so it is older than
    // the terminal. It becomes the panel's once it is written to again.
    const resumed = path.join(projectDir, `${OTHER}.jsonl`)
    fs.writeFileSync(
      resumed,
      user('continued') + assistant('m9', [{ type: 'text', text: 'appended' }]),
      'utf8',
    )
    age(resumed, 3_600_000)
    fs.rmSync(file)

    const { updates, tail } = make(Date.now())
    tail.poll()
    expect(updates).toHaveLength(0)

    fs.appendFileSync(resumed, assistant('m9', [{ type: 'text', text: ' more' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).at(-1)?.text).toBe('appended more')
  })

  it('ignores a transcript written just before the terminal started', () => {
    fs.rmSync(file) // nothing of ours; the only transcript predates the terminal
    const stale = path.join(projectDir, `${OTHER}.jsonl`)
    fs.writeFileSync(stale, user('finished long ago'), 'utf8')
    age(stale, 60_000)

    const { updates, tail } = make(Date.now())
    tail.poll()
    expect(updates).toHaveLength(0)
  })

  it('does not match a directory belonging to another working directory', () => {
    const other = path.join(root, 'another-project')
    fs.mkdirSync(other, { recursive: true })
    fs.writeFileSync(
      path.join(other, 'other.jsonl'),
      rec({
        type: 'user',
        cwd: 'D:\\Somewhere\\Else',
        timestamp: '2026-01-01T10:00:00.000Z',
        message: { role: 'user', content: 'not ours' },
      }),
      'utf8',
    )

    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'ours' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates).map((t) => t.text)).toEqual(['hi', 'ours'])
  })
})

describe('AssistantTextTail.reload', () => {
  it('re-reads the whole file, including turns written before it started', () => {
    // The reported need: the reader is incremental, so a panel opened on a
    // session already under way would otherwise show only what arrived since.
    fs.appendFileSync(
      file,
      user('early question') + assistant('m1', [{ type: 'text', text: 'early answer' }]),
      'utf8',
    )

    const updates: LatexUpdate[] = []
    const tail = new AssistantTextTail(CWD, (u) => updates.push(u), {
      pollMs: 10_000,
      root,
      startedAt: Date.now() - 10_000,
    })

    // Never polled: nothing has been read yet.
    expect(updates).toHaveLength(0)

    tail.reload()
    expect(lastTurns(updates).map((t) => t.text)).toEqual([
      'hi',
      'early question',
      'early answer',
    ])
  })

  it('replaces what it had rather than appending to it', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'once' }]), 'utf8')
    tail.poll()
    fs.appendFileSync(file, user('again'), 'utf8')
    tail.poll()
    tail.reload()
    const turns = lastTurns(updates)
    expect(turns.map((t) => t.text)).toEqual(['hi', 'once', 'again'])
    // Nothing was duplicated by the re-read.
    expect(turns.filter((t) => t.text === 'once')).toHaveLength(1)
  })

  it('clears the panel when the transcript has nothing in it', () => {
    const { updates, tail } = make()
    fs.appendFileSync(file, assistant('m1', [{ type: 'text', text: 'something' }]), 'utf8')
    tail.poll()
    expect(lastTurns(updates)).not.toHaveLength(0)

    fs.writeFileSync(file, '', 'utf8')
    tail.reload()
    expect(lastTurns(updates)).toEqual([])
  })
})
