/**
 * Supplies the conversation for the maths panel.
 *
 * The terminal gives us a perfect picture of the interface but its content is
 * plain text, and a terminal cannot typeset a formula. Rather than scrape the
 * ANSI stream — which is lossy, because the CLI redraws and reflows it — this
 * reads the transcript the CLI itself writes alongside the session, under
 * `~/.claude/projects/`. That gives clean, structured text with the LaTeX still
 * in its original form.
 *
 * Which transcript that is comes from the terminal's title, which the CLI sets
 * to the name of the conversation on screen; `conversationIndex` turns that name
 * into a working directory and a session id. The title is the only signal that
 * survives opening a conversation, because the file the CLI creates for it stays
 * empty until the next turn — what is on screen simply cannot be deduced from
 * what is being written. When no conversation can be resolved, which is the case
 * for a session that has not been named yet, the reader falls back to the newest
 * transcript written in the terminal's own directory.
 *
 * The whole conversation is read, not just the newest message: the panel shows
 * the entire conversation, so `reload()` goes back to the start of the file when
 * the panel is opened, while polling keeps appending to what it already has. A
 * conversation that was continued across several files is reassembled from them
 * in order and de-duplicated by record uuid, because the CLI copies records
 * verbatim when it carries a conversation into a new file.
 *
 * This is a reader only; nothing here writes to the CLI's storage.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findConversationByName } from './conversationIndex'
import { findPredecessors } from './transcriptChain'
import type { ConversationTurn, LatexUpdate } from '@shared/types'

/** How often the transcript file is polled for growth. */
const POLL_MS = 600
/**
 * Slack allowed on the start of the window.
 *
 * A transcript is written well after its terminal starts, so the slack only
 * ever matters for files written at almost exactly the same instant. Without
 * it, a file whose modification time lands a fraction of a millisecond before
 * `Date.now()` read — which is ordinary clock granularity, not a real ordering —
 * would be judged to predate the terminal and excluded, leaving the panel blank
 * for the session it belongs to.
 */
const START_SLACK_MS = 2000
/** A change within this window means the last turn is presumably still arriving. */
const STREAMING_WINDOW_MS = 1500

interface RawRecord {
  type?: string
  sessionId?: string
  /** Identifies one record. A conversation copied into a new file keeps these. */
  uuid?: string
  timestamp?: string
  cwd?: string
  isSidechain?: boolean
  message?: { id?: string; role?: string; content?: unknown }
}

/**
 * Openings of records the CLI writes into `user` records on its own behalf.
 *
 * Every one of these carries text exactly the way a prompt does, so without
 * this list they would appear in the panel as turns nobody sent. It is spelled
 * out rather than expressed as a rule such as "starts with a tag" because a
 * real prompt may legitimately start with either character — a pasted
 * `<html …>` document and a hand-typed `[TODO]` both occur in transcripts.
 *
 * Counts observed across 312 transcripts when this was written, as a rough
 * guide to how much each matters: `<local-command-caveat>` 82,
 * `<command-name>` 82, `<local-command-stdout>` 56, `[Image: source: …]` 43,
 * `<task-notification>` 31, `[Request interrupted by user]` 28,
 * `[Image: original …]` 20, `<ide_opened_file>` 5, `<command-message>` 5,
 * `<system-reminder>` 1.
 */
const CLI_AUTHORED_PREFIXES = [
  '<local-command-caveat>',
  '<local-command-stdout>',
  '<command-name>',
  '<command-message>',
  '<task-notification>',
  '<ide_opened_file>',
  '<system-reminder>',
  // Both spellings close a turn the user aborted; neither is something they said.
  '[Request interrupted by user',
  // The CLI's own caption for an attached image.
  '[Image: ',
]

/**
 * The label the CLI puts in front of a prompt that has images attached:
 * `[Image #3] …`, and sometimes several in a row. It is a transcript artefact,
 * not something the user typed, so it is removed. Stripping it from a prompt
 * that carried nothing but an image leaves no text at all, and that turn is
 * then dropped rather than shown empty.
 */
const IMAGE_LABEL = /^\s*\[Image #\d+\]\s*/

export function defaultProjectsRoot(): string {
  return path.join(os.homedir(), '.claude', 'projects')
}

function normaliseCwd(p: string): string {
  return p.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()
}

function isBlock(value: unknown, type: string): boolean {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as { type?: unknown }).type === type
  )
}

/**
 * The user's own words, or null when the record is not a prompt at all.
 *
 * A `user` record is three different things in practice: a prompt, a tool
 * result, or one of the CLI's bookkeeping records. Only the first is a turn.
 */
function userPromptText(content: unknown): string | null {
  let text: string
  if (typeof content === 'string') {
    text = content
  } else if (Array.isArray(content)) {
    // Tool results are typed `user` and are not part of what the panel shows.
    if (content.some((block) => isBlock(block, 'tool_result'))) return null
    text = content
      .filter((block) => isBlock(block, 'text'))
      .map((block) => (block as { text: string }).text)
      .join('')
  } else {
    return null
  }

  return cleanPrompt(text)
}

/** Removes the CLI's own records and its image labels; null if nothing is left. */
function cleanPrompt(text: string): string | null {
  const trimmed = text.trimStart()
  if (CLI_AUTHORED_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) return null

  let rest = trimmed
  while (IMAGE_LABEL.test(rest)) rest = rest.replace(IMAGE_LABEL, '')
  rest = rest.trim()
  return rest || null
}

function timestampMs(timestamp?: string): number {
  const parsed = timestamp ? Date.parse(timestamp) : Number.NaN
  return Number.isFinite(parsed) ? parsed : Date.now()
}

/** Extracts the `cwd` recorded inside a session file, reading only its head. */
function peekCwd(file: string): string | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const buf = Buffer.alloc(64 * 1024)
    const read = fs.readSync(fd, buf, 0, buf.length, 0)
    for (const line of buf.subarray(0, read).toString('utf8').split('\n')) {
      if (!line.includes('"cwd"')) continue
      try {
        const rec = JSON.parse(line) as RawRecord
        if (rec.cwd) return rec.cwd
      } catch {
        /* partial line at the buffer edge */
      }
    }
  } catch {
    /* unreadable */
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        /* already closed */
      }
    }
  }
  return null
}

/** The directory's session files, most recently written first. */
function sessionsNewestFirst(dir: string): string[] {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const files: { file: string; mtime: number }[] = []
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue
    const file = path.join(dir, name)
    try {
      files.push({ file, mtime: fs.statSync(file).mtimeMs })
    } catch {
      /* raced with a delete */
    }
  }
  return files.sort((a, b) => b.mtime - a.mtime).map((f) => f.file)
}

/**
 * The project directory whose sessions were recorded in `cwd`.
 *
 * The name is tried first, because it is the CLI's own answer and it costs
 * nothing to check. That name is a lossy encoding — every separator becomes a
 * dash — so it is never trusted on its own: the records inside still have to
 * name this working directory before the directory is accepted. Getting the
 * encoding wrong therefore costs a check, not a wrong answer.
 *
 * The fallback matters more than it looks. Matching on the `cwd` recorded
 * inside a file is not reliable by itself: a conversation carried into a new
 * file copies its records whole, `cwd` included, so a directory can hold
 * transcripts that name a working directory they were not filed under. That is
 * how a search by contents alone ended up answering with the wrong directory —
 * the panel then followed a transcript belonging to another project entirely.
 *
 * Every session file in a candidate is considered, newest first, rather than
 * just one of them. A project directory also collects stubs that record no
 * `cwd` at all, and whether one of those happens to sort first is up to the
 * filesystem — which is exactly how this used to fail: the directory was
 * sampled, the sample was empty, and a directory full of matching sessions was
 * skipped.
 */
function findProjectDir(root: string, cwd: string): string | null {
  const want = normaliseCwd(cwd)

  const named = path.join(root, cwd.replace(/[\\/:_.]/g, '-'))
  if (dirRecords(named, want)) return named

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = path.join(root, entry.name)
    if (dirRecords(dir, want)) return dir
  }
  return null
}

/** Whether a session in `dir` records that it ran in `want`. */
function dirRecords(dir: string, want: string): boolean {
  for (const file of sessionsNewestFirst(dir)) {
    const recorded = peekCwd(file)
    if (recorded && normaliseCwd(recorded) === want) return true
  }
  return false
}

/** The transcript written most recently at or after `sinceMs`. */
function newestSince(dir: string, sinceMs: number): string | null {
  let best: { file: string; mtime: number } | null = null
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return null
  }
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue
    const file = path.join(dir, name)
    try {
      const stat = fs.statSync(file)
      if (stat.mtimeMs < sinceMs) continue
      if (!best || stat.mtimeMs > best.mtime) best = { file, mtime: stat.mtimeMs }
    } catch {
      /* raced with a delete */
    }
  }
  return best?.file ?? null
}

export interface AssistantTextTailOptions {
  pollMs?: number
  root?: string
  /**
   * Epoch ms the terminal was created. Only transcripts written at or after it
   * are considered; defaults to now, which is what a real terminal wants.
   */
  startedAt?: number
  /**
   * Where the CLI keeps its per-conversation records. Defaults to the `jobs`
   * directory beside `root`, which is where the CLI puts it.
   */
  jobsRoot?: string
}

/** A conversation resolved from the terminal's title. */
interface LocatedConversation {
  /** The title this was resolved from, so a change is noticed. */
  title: string
  /** The project directory holding the conversation's transcripts. */
  dir: string
  /** The transcript of the session the conversation is currently on. */
  home: string
  sessionId: string
}

export class AssistantTextTail {
  private cwd: string
  private onUpdate: (update: LatexUpdate) => void
  private pollMs: number
  private root: string
  private jobsRoot: string
  /** Only transcripts written at or after this moment belong to this terminal. */
  private startedAt: number

  private timer: NodeJS.Timeout | null = null
  /**
   * The terminal's own project directory, searched only when no conversation
   * could be resolved from the title.
   */
  private projectDir: string | null = null
  private file: string | null = null
  private offset = 0
  private remainder = ''

  /** The conversation name the CLI reported for this terminal, if any. */
  private title = ''
  /** That title resolved to a conversation, kept so it is not re-resolved per poll. */
  private located: LocatedConversation | null = null
  /** The transcript a resolved conversation is being followed in. */
  private conversation: string | null = null
  /** Project directories already resolved, keyed by session id. */
  private dirs = new Map<string, string>()

  /** Every turn read so far, oldest first. */
  private turns: ConversationTurn[] = []
  /** The turn being appended to — always the last of `turns`. */
  private current: ConversationTurn | null = null
  /**
   * The assistant message id whose text was appended last. One turn can span
   * several of them, because the model is called again after each tool runs.
   */
  private messageId: string | null = null
  /**
   * Every record uuid that has become a turn. A conversation carried into a new
   * session is written there record for record, keeping its uuids, so without
   * this the same turns would appear twice once the copy lands.
   */
  private seen = new Set<string>()
  private lastChangeAt = 0
  /** Whether anything has been read since the last emit. */
  private dirty = false

  constructor(
    cwd: string,
    onUpdate: (update: LatexUpdate) => void,
    opts: AssistantTextTailOptions = {},
  ) {
    this.cwd = cwd
    this.onUpdate = onUpdate
    this.pollMs = opts.pollMs ?? POLL_MS
    this.root = opts.root ?? defaultProjectsRoot()
    this.jobsRoot = opts.jobsRoot ?? path.join(path.dirname(this.root), 'jobs')
    this.startedAt = opts.startedAt ?? Date.now()
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), this.pollMs)
    this.tick()
  }

  /** Reads any new bytes immediately, without waiting for the next poll. */
  poll(): void {
    this.tick()
  }

  /**
   * Tells the reader which conversation the terminal is showing.
   *
   * This is the title the CLI puts on its own window, so it changes the moment
   * the user moves to another conversation — including one whose transcripts
   * are filed under a different directory. The change is acted on immediately
   * rather than at the next poll: the panel should follow the terminal, not
   * trail it by a poll.
   */
  setTitle(title: string): void {
    const next = title.trim()
    if (next === this.title) return
    this.title = next
    this.located = null
    this.tick()
  }

  /**
   * Re-reads the whole conversation from the beginning and pushes it.
   *
   * Called when the panel is opened. Without it the panel would show only what
   * has been appended since the session started, which for a session already
   * under way is almost nothing.
   */
  reload(): void {
    this.tick(true)
    // No transcript at all to read: a panel opened on a session that has not
    // written anything yet is cleared rather than left stale.
    if (!this.file) this.emit()
  }

  /**
   * The transcript of this terminal's session, or null when there is none yet.
   *
   * This is the fallback: it only runs while the terminal's title names no
   * conversation the CLI has a record of. It cannot see outside the terminal's
   * own directory, which is exactly why it cannot be the only rule — a
   * conversation opened from another directory is written there, not here.
   *
   * It is the newest transcript written since this terminal started, re-chosen
   * on every poll. Both halves matter:
   *
   *  - *Since this terminal started* is what stops the panel showing a
   *    different conversation. A working directory collects one transcript per
   *    session that has ever run there, and taking the newest of those outright
   *    was wrong the moment a second session existed — which is exactly how
   *    somebody else's conversation ended up on screen. A session that has
   *    finished never writes again, so the window excludes it.
   *
   *  - *Re-chosen every poll* is what keeps the panel live: this session's
   *    transcript stays the one being written, so the conversation keeps
   *    arriving. Settling on a file once, or preferring the one that appeared
   *    first, both stop following the moment the session is written to again.
   *
   * KNOWN LIMITATION: in a directory where something else writes transcripts
   * while the terminal is idle — a background agent, or a second window — that
   * writer becomes the newest and the panel follows it until this session is
   * written to again. Telling them apart needs the CLI to report which session
   * it is actually running, which it does not do; the session id it accepts at
   * launch is not reliable either, because when its daemon already owns a
   * session for the directory the transcript lands under a different name.
   */
  private sessionFile(): string | null {
    if (!this.projectDir) return null
    return newestSince(this.projectDir, this.startedAt - START_SLACK_MS)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /**
   * Brings what the panel shows in line with what the terminal shows.
   *
   * The title is tried first and the directory-based fallback only if it names
   * nothing, so a conversation that has been resolved is never second-guessed
   * by a rule that cannot see outside the terminal's own directory.
   *
   * `force` throws away what has been read and reads it again, which is what
   * opening the panel asks for.
   */
  private tick(force = false): void {
    if (force) {
      this.conversation = null
      this.forget()
    }

    const located = this.locatedConversation()
    if (located) {
      this.followConversation(located, force)
      return
    }

    this.followAmbient(force)
  }

  /**
   * The conversation the terminal's title names, or null when there is no title
   * or the CLI has no record of such a conversation.
   */
  private locatedConversation(): LocatedConversation | null {
    if (!this.title) {
      this.located = null
      return null
    }
    // Resolved once per title: the lookup walks the CLI's records, and the
    // answer only changes when the title does.
    if (this.located?.title === this.title && fs.existsSync(this.located.home)) {
      return this.located
    }

    const found = findConversationByName(this.jobsRoot, this.title)
    if (!found) {
      this.located = null
      return null
    }
    const dir = this.dirOfSession(found.sessionId)
    if (!dir) {
      this.located = null
      return null
    }

    this.located = {
      title: this.title,
      dir,
      home: path.join(dir, `${found.sessionId}.jsonl`),
      sessionId: found.sessionId,
    }
    return this.located
  }

  /**
   * The project directory holding a session's transcript.
   *
   * Found by the session id, which is the file's name, deliberately not by the
   * working directory the records claim. A conversation carried into a new file
   * copies its records whole — `cwd` included — so a directory can hold
   * transcripts that name a working directory they do not belong to, and a
   * search by cwd then answers with the wrong directory for a conversation that
   * is sitting in the right one.
   */
  private dirOfSession(sessionId: string): string | null {
    const known = this.dirs.get(sessionId)
    if (known !== undefined) return known

    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(this.root, { withFileTypes: true })
    } catch {
      return null
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const dir = path.join(this.root, entry.name)
      if (fs.existsSync(path.join(dir, `${sessionId}.jsonl`))) {
        // Only a hit is remembered: a miss means the CLI has not written the
        // file yet, and the next poll should look again.
        this.dirs.set(sessionId, dir)
        return dir
      }
    }
    return null
  }

  /**
   * Follows a conversation the title resolved to.
   *
   * Its turns are spread over the files it was continued through, and only the
   * last of them is written to from here on, so the earlier ones are read once
   * and the last one is polled like any other transcript.
   */
  private followConversation(located: LocatedConversation, force = false): void {
    if (located.home !== this.conversation || force) {
      // A different conversation: whatever has been read belongs to the old one.
      this.conversation = located.home
      this.file = located.home
      this.forget()
      for (const file of findPredecessors(located.dir, located.sessionId)) this.readWhole(file)
      this.readNew()
      // Pushed even when the conversation has no turns on disk yet. Leaving the
      // previous conversation on screen is the one outcome that is always
      // wrong, and it is what this app used to do: nothing is written for a
      // conversation that has just been opened until its next turn.
      this.emit()
      return
    }

    this.file = located.home
    this.readNew()
    this.maybeEmit()
  }

  /**
   * The rule of last resort: the newest transcript written in the terminal's own
   * directory. Used until the CLI has named the conversation — a session has no
   * name until the model has titled it.
   */
  private followAmbient(force = false): void {
    // Nothing the title resolved to, so nothing is being followed by name.
    this.conversation = null

    if (!this.projectDir) {
      this.projectDir = findProjectDir(this.root, this.cwd)
      if (!this.projectDir) return
    }

    const file = this.sessionFile()
    if (!file) return

    if (file !== this.file) {
      // A different session file now owns this terminal; read it from the top.
      this.file = file
      this.forget()
      this.readNew()
      // Pushed even when the new transcript is empty, which is what a session
      // that has just been opened looks like. Keeping the previous conversation
      // on screen is the one thing that is certainly wrong: the terminal is not
      // showing it any more.
      this.emit()
      return
    }

    this.readNew()
    // A forced read is the panel opening, which pushes what is there even when
    // that is nothing at all.
    if (force) this.emit()
    else this.maybeEmit()
  }

  /** Drops everything read so far, so the next read starts from the top. */
  private forget(): void {
    this.offset = 0
    this.remainder = ''
    this.turns = []
    this.current = null
    this.messageId = null
    this.seen.clear()
    this.dirty = false
  }

  /**
   * Reads a file from beginning to end, once.
   *
   * For the earlier files of a continued conversation: nothing more is ever
   * written to them, so there is nothing to follow — only turns to take.
   */
  private readWhole(file: string): void {
    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      /* unreadable; the turns it held simply do not appear */
      return
    }
    for (const line of text.split('\n')) this.consume(line)
  }

  private readNew(): void {
    if (!this.file) return
    let fd: number | null = null
    try {
      const stat = fs.statSync(this.file)
      if (stat.size <= this.offset) return

      fd = fs.openSync(this.file, 'r')
      const length = stat.size - this.offset
      const buf = Buffer.alloc(length)
      const read = fs.readSync(fd, buf, 0, length, this.offset)
      this.offset += read

      // Explicit UTF-8: the Windows default code page mangles CJK content.
      const chunk = this.remainder + buf.subarray(0, read).toString('utf8')
      const lines = chunk.split('\n')
      this.remainder = lines.pop() ?? ''
      for (const line of lines) this.consume(line)
    } catch {
      /* file rotated or locked mid-write */
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd)
        } catch {
          /* already closed */
        }
      }
    }
  }

  private consume(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return
    // Cheap filter before parsing: most records are bookkeeping. Whitespace is
    // optional — the CLI writes compact JSON, but nothing guarantees a producer
    // will, and being strict here drops records silently instead of failing.
    if (!/"type"\s*:\s*"(assistant|user)"/.test(trimmed)) return

    let rec: RawRecord
    try {
      rec = JSON.parse(trimmed) as RawRecord
    } catch {
      return
    }
    // Subagent turns would otherwise be spliced into the main conversation.
    if (rec.isSidechain) return
    // A record copied into a later file keeps its uuid, so seeing one twice is
    // the same record arriving again, not a second turn.
    if (rec.uuid) {
      if (this.seen.has(rec.uuid)) return
      this.seen.add(rec.uuid)
    }

    if (rec.type === 'user') {
      const text = userPromptText(rec.message?.content)
      // Not a prompt: a tool result, or one of the CLI's own records. It ends
      // nothing and starts nothing.
      if (text === null) return
      this.openTurn('user', text, rec.timestamp)
      return
    }
    if (rec.type !== 'assistant') return

    const content = rec.message?.content
    if (!Array.isArray(content)) return

    const text = content
      .filter((block) => isBlock(block, 'text'))
      .map((block) => (block as { text: string }).text)
      .join('')
    /*
     * A message that calls a tool is work in progress, not an answer: whatever
     * it says alongside the call is commentary on the way to the answer, and
     * the panel keeps to the answer.
     *
     * This is decided on the call rather than when the turn ends, because a
     * turn does not always end with an answer. When the model is interrupted,
     * or the window is closed, the last thing on disk is exactly this — a tool
     * call with a remark in front of it — and that remark is the one thing the
     * user asked not to see.
     */
    const working = content.some((block) => isBlock(block, 'tool_use'))

    const id = rec.message?.id ?? null
    if (this.current?.role !== 'assistant') {
      // The reply to a prompt we kept, or one that has no prompt before it on
      // disk — a session resumed from an earlier point.
      this.openTurn('assistant', working ? '' : text, rec.timestamp)
      this.messageId = id
      return
    }

    if (working) {
      this.current.text = ''
    } else if (id && id !== this.messageId) {
      // The model was called again after a tool ran, so this message is what it
      // has to say about the prompt that opened the turn. It replaces the
      // commentary rather than being appended to it; the terminal keeps all of
      // it, exactly as written.
      this.current.text = text
    } else {
      // Further records of the same message — it was split across several,
      // one per content block.
      this.current.text += text
    }

    this.messageId = id
    if (text || working) {
      this.lastChangeAt = Date.now()
      this.dirty = true
    }
  }

  private openTurn(
    role: ConversationTurn['role'],
    text: string,
    timestamp?: string,
  ): void {
    const turn: ConversationTurn = { role, text, at: timestampMs(timestamp) }
    this.turns.push(turn)
    this.current = turn
    this.messageId = null
    this.lastChangeAt = Date.now()
    this.dirty = true
  }

  private maybeEmit(): void {
    if (!this.dirty || this.turns.length === 0) return
    this.emit()
  }

  private emit(): void {
    this.dirty = false
    this.onUpdate({
      // Snapshotted: turn objects are appended to in place as more records
      // arrive, so handing out the live array would rewrite what a listener has
      // already been given.
      //
      // An assistant turn with no text is one that never answered — the model
      // was interrupted with a tool still running, or is still working. It is
      // left out rather than shown as an empty reply; the prompt that opened it
      // stays, because that is the user's own words.
      turns: this.turns
        .filter((turn) => turn.role === 'user' || turn.text !== '')
        .map((turn) => ({ ...turn })),
      streaming: Date.now() - this.lastChangeAt < STREAMING_WINDOW_MS,
    })
  }
}
