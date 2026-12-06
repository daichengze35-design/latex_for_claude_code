/**
 * Chooses the directory a new session starts in.
 *
 * `process.cwd()` is the obvious answer and the wrong one. The portable build
 * unpacks itself into a fresh temp directory on every launch, so sessions would
 * open somewhere different each time — and because Claude Code files its
 * transcripts under a directory derived from the working directory, each run
 * would scatter them into a path nobody could find again.
 *
 * The alternatives, in order:
 *
 *  - the folder the portable executable actually sits in, which electron-builder
 *    publishes as `PORTABLE_EXECUTABLE_DIR` precisely because the running
 *    process cannot work it out for itself;
 *  - the install directory, for an installed build;
 *  - the working directory as-is, which under `npm run dev` is the project.
 *
 * A directory chosen in Settings always takes precedence over all of these.
 */
import path from 'node:path'

export interface DefaultCwdInputs {
  /** `PORTABLE_EXECUTABLE_DIR`, set only by the portable build. */
  portableDir?: string
  isPackaged: boolean
  /** `app.getPath('exe')` — the temp path, for a portable build. */
  exePath: string
  /** `process.cwd()`, meaningful only in development. */
  devCwd: string
}

export function resolveDefaultCwd(inputs: DefaultCwdInputs): string {
  if (inputs.portableDir) return inputs.portableDir
  if (inputs.isPackaged) return path.dirname(inputs.exePath)
  return inputs.devCwd
}
