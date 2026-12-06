/**
 * The earlier files a conversation was continued through.
 *
 * When the CLI continues a session it starts a new transcript and marks the old
 * one with a record naming the session it was continued into:
 *
 *     {"type":"continued-in","sessionId":"<old>","continuedInSessionId":"<new>"}
 *
 * The marker is therefore written into the *older* file and points forwards, so
 * a conversation is read by starting at the file that is live now and walking
 * backwards: find the file that says it was continued into this session, then
 * the file that was continued into that one, and so on.
 *
 * This matters because a conversation that has just been opened is *only* the
 * chain. Its newest file holds the title and nothing else until the next turn,
 * and the turns it eventually receives are copied verbatim from the older files
 * — same record uuids, same timestamps. Reading the chain is what lets the panel
 * show a conversation the moment it is opened rather than one message later,
 * and the duplicated records are what the reader's uuid de-duplication is for.
 *
 * Only the tail of each candidate is read: the marker is appended when the
 * session is continued, so it is always near the end of the file, and the head
 * of a transcript can be megabytes of attachments.
 */
import fs from 'node:fs'
import path from 'node:path'

/** How far back from the end of a file the marker is looked for. */
const TAIL_BYTES = 256 * 1024

/** How far the chain is followed, as a guard against a corrupt pair of markers. */
const MAX_DEPTH = 10

export interface ChainOptions {
  tailBytes?: number
  maxDepth?: number
}

interface Tail {
  file: string
  /** The id the file's own records claim, falling back to its name. */
  sessionId: string
  /** Every session this file was continued into. */
  continuedInto: string[]
}

/**
 * Reads the last `tailBytes` of a file and reports what it says about
 * continuation. Lines are parsed individually: the first may be cut in half by
 * the window, and a single unreadable line is not a reason to give up.
 */
function readTail(file: string, tailBytes: number): Tail | null {
  let text: string
  try {
    const size = fs.statSync(file).size
    const start = Math.max(0, size - tailBytes)
    const buffer = Buffer.alloc(size - start)
    const fd = fs.openSync(file, 'r')
    try {
      fs.readSync(fd, buffer, 0, buffer.length, start)
    } finally {
      fs.closeSync(fd)
    }
    text = buffer.toString('utf8')
  } catch {
    return null
  }

  let sessionId: string | null = null
  const continuedInto: string[] = []
  for (const line of text.split('\n')) {
    if (!line.includes('"sessionId"') && !line.includes('"continuedInSessionId"')) continue
    let record: { type?: string; sessionId?: string; continuedInSessionId?: string }
    try {
      record = JSON.parse(line) as typeof record
    } catch {
      // The partial first line of the window, or a torn write.
      continue
    }
    if (record.sessionId && !sessionId) sessionId = record.sessionId
    if (record.type === 'continued-in' && record.continuedInSessionId) {
      continuedInto.push(record.continuedInSessionId)
    }
  }

  return { file, sessionId: sessionId ?? path.basename(file, '.jsonl'), continuedInto }
}

/** The file in `dir` that was continued into `sessionId`, if there is one. */
function continuedInto(dir: string, sessionId: string, tailBytes: number): Tail | null {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return null
  }

  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue
    // A file is never its own predecessor. Both spellings are checked because
    // an archive copy of a session keeps the id in its name with a suffix.
    if (name.slice(0, -'.jsonl'.length) === sessionId) continue
    const tail = readTail(path.join(dir, name), tailBytes)
    if (tail?.continuedInto.includes(sessionId)) return tail
  }
  return null
}

/**
 * The files holding the earlier part of the conversation that ends in
 * `sessionId`, oldest first. Empty for a conversation that was never continued.
 */
export function findPredecessors(
  dir: string,
  sessionId: string,
  options: ChainOptions = {},
): string[] {
  const tailBytes = options.tailBytes ?? TAIL_BYTES
  const maxDepth = options.maxDepth ?? MAX_DEPTH

  const chain: string[] = []
  const seen = new Set([sessionId])
  let current = sessionId

  for (let depth = 0; depth < maxDepth; depth += 1) {
    const previous = continuedInto(dir, current, tailBytes)
    if (!previous) break
    // A pair of markers pointing at each other would otherwise loop forever.
    if (seen.has(previous.sessionId)) break
    seen.add(previous.sessionId)
    chain.unshift(previous.file)
    current = previous.sessionId
  }

  return chain
}
