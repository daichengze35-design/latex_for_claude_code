/**
 * Which conversation a terminal has open, according to the CLI's own records.
 *
 * The transcript being written cannot answer this. Opening a conversation
 * creates a new session file holding nothing but its name and does not copy the
 * conversation into it until the next turn, so at the moment the panel needs an
 * answer the file is empty — which is precisely how the panel used to end up
 * showing the previous conversation until a message was sent.
 *
 * What does answer it is the title bar. The CLI puts the conversation's name
 * there, and it keeps one small record per conversation under
 * `~/.claude/jobs/`, whose `name` is that same string. Matching the title
 * against those records gives the conversation's working directory and session
 * id, which is everything needed to find its transcript.
 *
 * The working directory matters as much as the id: a conversation resumed from
 * elsewhere is recorded in the project directory of *its own* cwd, not the one
 * the terminal happens to run in. An app that only ever looked in its own
 * terminal's directory would report no transcript at all for such a
 * conversation, however long it had been running.
 */
import fs from 'node:fs'
import path from 'node:path'

export interface ConversationLocation {
  /** The working directory the conversation belongs to. */
  cwd: string
  /** The session id whose transcript holds it. */
  sessionId: string
}

/** How long one scan of the job records is reused. */
const CACHE_MS = 5000

/** Age at which a scan is redone rather than answering "no such conversation". */
const MISS_RETRY_MS = 1000

/**
 * Names shorter than this are not accepted as a partial match. Four characters
 * of an unrelated title is a coincidence, not evidence.
 */
const MIN_PARTIAL_NAME = 8

interface Entry extends ConversationLocation {
  /** The CLI's own clock for the record, used to pick between duplicates. */
  updatedAt: number
}

interface Snapshot {
  root: string
  at: number
  byName: Map<string, Entry>
}

let snapshot: Snapshot | null = null

/** Reads every job record into a name -> conversation map. */
function scan(jobsRoot: string): Map<string, Entry> {
  const byName = new Map<string, Entry>()

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(jobsRoot, { withFileTypes: true })
  } catch {
    // No CLI has ever run here, or the records were cleaned up.
    return byName
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    let record: Record<string, unknown>
    try {
      record = JSON.parse(
        fs.readFileSync(path.join(jobsRoot, entry.name, 'state.json'), 'utf8'),
      ) as Record<string, unknown>
    } catch {
      // A half-written or absent record; the next scan will pick it up.
      continue
    }

    const { name, cwd, sessionId } = record
    if (typeof name !== 'string' || !name) continue
    if (typeof cwd !== 'string' || !cwd) continue
    if (typeof sessionId !== 'string' || !sessionId) continue

    const candidate: Entry = {
      cwd,
      sessionId,
      updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : 0,
    }
    // More than one record can carry a name — a conversation that has been
    // continued, or one that was parked. The newest record owns it.
    const previous = byName.get(name)
    if (!previous || candidate.updatedAt >= previous.updatedAt) byName.set(name, candidate)
  }

  return byName
}

/**
 * The conversation the CLI presents under `name`, or null when it knows of none.
 *
 * A title bar is free to decorate a name, so a title that a known name starts or
 * ends is accepted as well. A name appearing in the middle is not: that is how
 * an unrelated title would be matched against the wrong conversation.
 */
export function findConversationByName(
  jobsRoot: string,
  name: string,
): ConversationLocation | null {
  const wanted = name.trim()
  if (!wanted) return null

  const now = Date.now()
  if (!snapshot || snapshot.root !== jobsRoot || now - snapshot.at > CACHE_MS) {
    snapshot = { root: jobsRoot, at: now, byName: scan(jobsRoot) }
  }

  let found = lookup(snapshot.byName, wanted)
  if (!found && now - snapshot.at > MISS_RETRY_MS) {
    // A conversation that has only just been opened can be missing from a scan
    // that is still warm. Looking again before answering "no such conversation"
    // costs one pass over a few small files, and the alternative is the panel
    // holding the wrong conversation until the cache happens to expire.
    snapshot = { root: jobsRoot, at: now, byName: scan(jobsRoot) }
    found = lookup(snapshot.byName, wanted)
  }
  return found
}

function lookup(byName: Map<string, Entry>, wanted: string): ConversationLocation | null {
  const exact = byName.get(wanted)
  if (exact) return { cwd: exact.cwd, sessionId: exact.sessionId }

  let best: Entry | null = null
  let bestLength = MIN_PARTIAL_NAME - 1
  for (const [candidate, entry] of byName) {
    if (candidate.length <= bestLength) continue
    if (!wanted.startsWith(candidate) && !wanted.endsWith(candidate)) continue
    best = entry
    bestLength = candidate.length
  }
  return best ? { cwd: best.cwd, sessionId: best.sessionId } : null
}
