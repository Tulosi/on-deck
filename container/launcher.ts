// The container's first process (docs/ADMIN-BUILD-PLAN.md → At 1.0 → "Update now"). It is part of the image and never
// replaced by an update, so it stays small. It starts the server, either from the image's own code or from a signed
// bundle in the data volume, and brings it back if an update doesn't come up:
//   · A bundle runs only if its signature, size and SHA-256 check out against the public key in the image, every start.
//   · The image's own code runs when there is no bundle, the bundle isn't newer than the image, or the image's Deno
//     version or minimum version rules the bundle out. A newer image always beats an older bundle.
//   · A server that exits with code 75 is asked to restart (that is how "Update now" and "Roll back" restart it).
//   · After an update the new server must answer /healthz with its own version within 90 seconds, or the launcher goes
//     back to the previous code and, for an update, puts back the database backup taken just before it.
import { join } from 'node:path'
import {
  isVersion,
  newerThan,
  readState,
  RESTART_CODE,
  storeDir,
  updatesDir,
  writeState,
  type Pending,
  type UpdateState,
} from './updateState.ts'
import { unpack, verify, writeTree } from './updateBundle.ts'

const KEY_FILE = new URL('./update-key.pub', import.meta.url)

export async function publicKey(): Promise<string> {
  try {
    return (await Deno.readTextFile(KEY_FILE)).trim()
  } catch {
    return 'unset'
  }
}

export interface Choice {
  /** The bundle's version, or null to run the image's own code. */
  version: string | null
  files?: Map<string, Uint8Array<ArrayBuffer>>
  /** Why a bundle in the state wasn't used (shown in Admin). */
  reason?: string
}

/** Which code should run now. Never throws: any doubt means the image's own code. */
export async function choose(dataDir: string, state: UpdateState, image: string | null, key: string): Promise<Choice> {
  const want = state.active
  if (!want) return { version: null }
  if (!isVersion(image)) return { version: null, reason: 'This is a development image; it doesn’t run bundles.' }
  try {
    const dir = storeDir(dataDir, want)
    const manifestBytes = (await Deno.readFile(join(dir, 'manifest.json'))) as Uint8Array<ArrayBuffer>
    const sig = await Deno.readTextFile(join(dir, 'manifest.sig'))
    const bundle = (await Deno.readFile(join(dir, 'bundle.gz'))) as Uint8Array<ArrayBuffer>
    const m = await verify(manifestBytes, sig, bundle, key)
    if (m.version !== want) return { version: null, reason: 'The saved update isn’t the version it says it is.' }
    if (!newerThan(m.version, image))
      return { version: null, reason: `The image (${image}) is as new as the update, so it runs its own code.` }
    if (m.deno !== Deno.version.deno) return { version: null, reason: 'The update needs a different Deno than this image has.' }
    if (newerThan(m.minImage, image)) return { version: null, reason: `The update needs image ${m.minImage} or newer.` }
    return { version: want, files: await unpack(bundle) }
  } catch (err) {
    return { version: null, reason: String((err as Error)?.message ?? err) }
  }
}

/** Puts the database back from a backup, removing the write-ahead files that belong to the replaced one. */
export async function restoreDatabase(dataDir: string, backup: string) {
  for (const f of ['ondeck.sqlite-wal', 'ondeck.sqlite-shm']) await Deno.remove(join(dataDir, f)).catch(() => undefined)
  await Deno.copyFile(backup, join(dataDir, 'ondeck.sqlite'))
}

/** An update that didn't come up: go back, and say why. Returns the new state. */
export async function failPending(dataDir: string, state: UpdateState, why: string): Promise<UpdateState> {
  const p = state.pending as Pending
  if (p.dbBackup) await restoreDatabase(dataDir, p.dbBackup).catch((e) => console.error('Restoring the database failed:', e))
  const next: UpdateState = {
    ...state,
    active: p.previous,
    pending: null,
    lastResult: {
      at: new Date().toISOString(),
      ok: false,
      version: p.version,
      message: p.dbBackup
        ? `${why} Went back to the previous version and put the database back as it was.`
        : `${why} Stayed on the current version.`,
    },
  }
  await writeState(dataDir, next)
  return next
}

async function healthy(port: string, version: string, child: Deno.ChildProcess, ms: number): Promise<string | null> {
  let exited = false
  void child.status.then(() => (exited = true))
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (exited) return 'The new version stopped while starting.'
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(2000) })
      const body = await r.json().catch(() => null)
      if (r.ok && body?.ok && body.version === version) return null
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  return 'The new version didn’t answer in time.'
}

/** Keeps only what can still be needed: the unpacked code now running, and the stored bundles in use or in line to be. */
async function prune(dataDir: string, state: UpdateState, running: string | null) {
  const keep = new Set([state.active, state.previous, state.pending?.version].filter(Boolean) as string[])
  for (const [folder, wanted] of [
    ['store', keep],
    ['run', new Set([running ?? ''])],
  ] as const) {
    try {
      for await (const e of Deno.readDir(join(updatesDir(dataDir), folder))) {
        if (e.isDirectory && !wanted.has(e.name)) await Deno.remove(join(updatesDir(dataDir), folder, e.name), { recursive: true })
      }
    } catch {
      // Nothing there yet.
    }
  }
}

async function cacheDeps(dir: string): Promise<string | null> {
  const entries: string[] = [join(dir, 'container/server.ts')]
  for await (const e of Deno.readDir(join(dir, 'supabase/functions'))) {
    if (e.isDirectory && !e.name.startsWith('_')) entries.push(join(dir, 'supabase/functions', e.name, 'index.ts'))
  }
  const out = await new Deno.Command('deno', {
    args: ['cache', ...entries],
    stdout: 'null',
    stderr: 'piped',
    signal: AbortSignal.timeout(300_000),
  }).output()
  return out.success ? null : `Fetching the new version’s packages failed: ${new TextDecoder().decode(out.stderr).slice(-200).trim()}`
}

async function main() {
  const dataDir = Deno.env.get('DATA_DIR') ?? '/data'
  const image = Deno.env.get('ONDECK_IMAGE_VERSION') ?? Deno.env.get('ONDECK_VERSION') ?? 'dev'
  const port = Deno.env.get('PORT') ?? '8080'
  const key = await publicKey()
  let child: Deno.ChildProcess | null = null
  let stopping = false
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    Deno.addSignalListener(sig, () => {
      stopping = true
      try {
        child?.kill('SIGTERM')
      } catch {
        // Already gone.
      }
    })
  }
  let quick = 0

  while (!stopping) {
    let state = await readState(dataDir)
    let choice = await choose(dataDir, state, image, key)
    let dir = '/app'
    let version = choice.version ?? image
    if (state.pending && choice.reason) {
      state = await failPending(dataDir, state, choice.reason)
      choice = await choose(dataDir, state, image, key)
      version = choice.version ?? image
    }
    if (choice.files && choice.version) {
      dir = join(updatesDir(dataDir), 'run', choice.version)
      await writeTree(choice.files, dir)
      const problem = await cacheDeps(dir).catch((e) => String(e))
      if (problem) {
        console.error(problem)
        if (state.pending) {
          state = await failPending(dataDir, state, problem)
          continue
        }
        state = {
          ...state,
          active: null,
          lastResult: { at: new Date().toISOString(), ok: false, version: choice.version, message: problem },
        }
        await writeState(dataDir, state)
        continue
      }
    } else if (choice.reason) console.log(`Running the image's own code: ${choice.reason}`)
    // Where the CLI wrapper finds the code that is running.
    await Deno.mkdir(join(updatesDir(dataDir), 'run'), { recursive: true }).catch(() => undefined)
    await Deno.writeTextFile(join(updatesDir(dataDir), 'run', 'ACTIVE'), dir).catch(() => undefined)

    console.log(`Starting On Deck ${version}${choice.version ? ' (update bundle)' : ''}`)
    const started = Date.now()
    child = new Deno.Command('deno', {
      args: [
        'run',
        '--allow-net',
        '--allow-env',
        '--allow-read',
        `--allow-write=${dataDir}`,
        '--allow-sys',
        join(dir, 'container/server.ts'),
      ],
      cwd: dir,
      env: {
        ...Deno.env.toObject(),
        WEB_DIR: join(dir, 'web'),
        FUNCTIONS_DIR: join(dir, 'supabase/functions'),
        ONDECK_VERSION: version,
        ONDECK_IMAGE_VERSION: image,
        ONDECK_LAUNCHER: '1',
      },
      stdout: 'inherit',
      stderr: 'inherit',
    }).spawn()

    if (state.pending) {
      const problem = await healthy(port, version, child, 90_000)
      if (problem) {
        try {
          child.kill('SIGTERM')
        } catch {
          // Gone already.
        }
        await Promise.race([child.status, new Promise((r) => setTimeout(r, 10_000))])
        try {
          child.kill('SIGKILL')
        } catch {
          // Gone already.
        }
        await child.status.catch(() => undefined)
        state = await failPending(dataDir, state, problem)
        continue
      }
      state = {
        ...state,
        previous: state.pending.previous,
        pending: null,
        lastResult: { at: new Date().toISOString(), ok: true, version, message: `Now running ${version}.` },
      }
      await writeState(dataDir, state)
      await prune(dataDir, state, choice.version)
      console.log(`On Deck ${version} is up`)
    }

    const status = await child.status
    child = null
    if (stopping) Deno.exit(status.code === RESTART_CODE ? 0 : status.code)
    if (status.code === RESTART_CODE) {
      quick = 0
      continue
    }
    // A crash. A bundle that keeps crashing straight after starting is dropped for the image's own code.
    if (Date.now() - started < 60_000) quick++
    else quick = 0
    if (quick >= 3 && choice.version) {
      await writeState(dataDir, {
        ...(await readState(dataDir)),
        active: null,
        lastResult: {
          at: new Date().toISOString(),
          ok: false,
          version: choice.version,
          message: 'The update kept stopping, so the image’s own version runs instead.',
        },
      })
      quick = 0
      continue
    }
    if (!choice.version || quick >= 3) Deno.exit(status.code || 1)
    await new Promise((r) => setTimeout(r, 2000))
  }
}

if (import.meta.main) await main()
