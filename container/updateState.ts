// What the launcher and the server both need to know about updates, kept as one small file in the data volume:
// /data/updates/state.json. The bundles themselves are kept beside it, in /data/updates/store/<version>/, and are
// checked against the signature every time they are used, so nothing in this file is trusted as proof of anything.

/** The exit code that asks the launcher to start the server again (after an update or a roll back). */
export const RESTART_CODE = 75

export interface Pending {
  /** The code being started: a bundle's version, or null for the image's own code. */
  version: string | null
  /** What to go back to if it doesn't come up healthy. */
  previous: string | null
  /** An update restores the database backup taken just before it; a rollback never does (that would lose changes). */
  dbBackup: string | null
}

export interface UpdateResult {
  at: string
  ok: boolean
  version: string | null
  message: string
}

export interface UpdateState {
  /** The bundle in use; null = the image's own code. */
  active: string | null
  /** The bundle before it (null = the image's own code), for "Roll back". */
  previous: string | null
  pending: Pending | null
  lastResult: UpdateResult | null
}

export const EMPTY: UpdateState = { active: null, previous: null, pending: null, lastResult: null }

export const updatesDir = (dataDir: string) => `${dataDir}/updates`
export const storeDir = (dataDir: string, version: string) => `${updatesDir(dataDir)}/store/${version}`
const stateFile = (dataDir: string) => `${updatesDir(dataDir)}/state.json`

export async function readState(dataDir: string): Promise<UpdateState> {
  try {
    const s = JSON.parse(await Deno.readTextFile(stateFile(dataDir)))
    return { ...EMPTY, ...s }
  } catch {
    return { ...EMPTY }
  }
}

/** Written to a temporary file and renamed, so a crash never leaves half a file. */
export async function writeState(dataDir: string, state: UpdateState) {
  await Deno.mkdir(updatesDir(dataDir), { recursive: true })
  const tmp = `${stateFile(dataDir)}.tmp`
  await Deno.writeTextFile(tmp, JSON.stringify(state, null, 2))
  await Deno.rename(tmp, stateFile(dataDir))
}

function parts(v: string | null | undefined): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec((v ?? '').trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

export const isVersion = (v: string | null | undefined): v is string => parts(v) !== null

/** Is `a` a higher version than `b` (by number; a pre-release of the same number is older)? */
export function newerThan(a: string, b: string): boolean {
  const x = parts(a)
  const y = parts(b)
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return /-/.test(b) && !/-/.test(a)
}

export const majorOf = (v: string) => parts(v)?.[0] ?? null
