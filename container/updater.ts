// "Update now" and "Roll back", the server's half (the launcher, launcher.ts, does the starting and the putting-back).
// Apply = download the release's signed bundle, check it, keep it, back up the database, and ask the launcher to start it.
// Nothing here runs a bundle: the launcher re-checks the signature on every start, with the key in the image.
import { backup as copyDatabase, type DatabaseSync } from 'node:sqlite'
import { HttpError } from '../supabase/functions/_shared/http.ts'
import type { LatestRelease, Updater } from '../supabase/functions/_shared/updates.ts'
import { isVersion, newerThan, readState, storeDir, updatesDir, writeState } from './updateState.ts'
import { MAX_TOTAL_BYTES, unpack, verify } from './updateBundle.ts'

const KEY_FILE = Deno.env.get('ONDECK_UPDATE_KEY_FILE') ?? '/app/container/update-key.pub'

/** The image's own key (not any bundle's), or 'unset'. */
async function imageKey(): Promise<string> {
  try {
    return (await Deno.readTextFile(KEY_FILE)).trim() || 'unset'
  } catch {
    return 'unset'
  }
}

async function download(url: string, max: number, doFetch: typeof fetch): Promise<Uint8Array<ArrayBuffer>> {
  let res: Response
  try {
    res = await doFetch(url, { signal: AbortSignal.timeout(300_000), headers: { 'user-agent': 'on-deck-selfhost' } })
  } catch {
    throw new HttpError(502, 'Couldn’t download the update. Check the server’s internet connection and try again.')
  }
  if (!res.ok || !res.body) throw new HttpError(502, `The update download failed (${res.status}).`)
  const parts: Uint8Array[] = []
  let total = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel()
      throw new HttpError(400, 'The update file is larger than expected, so it was refused.')
    }
    parts.push(value)
  }
  const out = new Uint8Array(new ArrayBuffer(total))
  let at = 0
  for (const p of parts) (out.set(p, at), (at += p.length))
  return out
}

export function createUpdater(opts: { db: DatabaseSync; dataDir: string; restart: () => void; fetch?: typeof fetch }): Updater {
  const doFetch = opts.fetch ?? fetch
  const image = () => Deno.env.get('ONDECK_IMAGE_VERSION') ?? ''
  const running = () => Deno.env.get('ONDECK_VERSION') ?? ''
  const ready = () => Deno.env.get('ONDECK_LAUNCHER') === '1' && isVersion(image())
  let busy = false

  async function guard<T>(f: () => Promise<T>): Promise<T> {
    if (busy) throw new HttpError(409, 'An update is already in progress.')
    busy = true
    try {
      return await f()
    } finally {
      busy = false
    }
  }

  return {
    async status() {
      const s = await readState(opts.dataDir)
      const hasKey = (await imageKey()) !== 'unset'
      return {
        ready: ready(),
        hasKey,
        running: s.active,
        rollbackTo: s.active && !s.pending ? (s.previous ?? image()) : null,
        lastResult: s.lastResult,
      }
    },

    apply: (release: LatestRelease) =>
      guard(async () => {
        if (!ready()) throw new HttpError(400, 'This install can’t update itself. Use the command instead.')
        const key = await imageKey()
        if (key === 'unset') throw new HttpError(400, 'This image has no update key. Use the command instead.')
        if (!release.bundle) throw new HttpError(400, 'This release has no in-app update. Use the command instead.')
        const state = await readState(opts.dataDir)
        if (state.pending) throw new HttpError(409, 'An update is already in progress.')

        const manifestBytes = await download(release.bundle.manifest, 64 * 1024, doFetch)
        const signature = new TextDecoder().decode(await download(release.bundle.signature, 1024, doFetch))
        const archive = await download(release.bundle.archive, MAX_TOTAL_BYTES, doFetch)
        let manifest
        try {
          manifest = await verify(manifestBytes, signature, archive, key)
          await unpack(archive) // refuses an archive with files it shouldn't hold
        } catch (err) {
          throw new HttpError(400, (err as Error).message)
        }
        if (manifest.version !== release.version)
          throw new HttpError(400, 'The update isn’t the version the release says, so it was refused.')
        if (!newerThan(manifest.version, running())) throw new HttpError(400, 'That isn’t newer than the version running now.')
        if (manifest.deno !== Deno.version.deno || newerThan(manifest.minImage, image()))
          throw new HttpError(400, 'This update needs the new image. Use the command instead.')

        // Keep the files, then the database backup, then ask for the restart: in that order, so a stop part-way changes nothing.
        const dir = storeDir(opts.dataDir, manifest.version)
        const tmp = `${dir}.tmp`
        await Deno.remove(tmp, { recursive: true }).catch(() => undefined)
        await Deno.mkdir(tmp, { recursive: true })
        await Deno.writeFile(`${tmp}/manifest.json`, manifestBytes)
        await Deno.writeTextFile(`${tmp}/manifest.sig`, signature)
        await Deno.writeFile(`${tmp}/bundle.gz`, archive)
        await Deno.remove(dir, { recursive: true }).catch(() => undefined)
        await Deno.rename(tmp, dir)
        const dbBackup = `${updatesDir(opts.dataDir)}/pre-${manifest.version}.sqlite`
        await copyDatabase(opts.db, dbBackup)
        await writeState(opts.dataDir, {
          ...state,
          active: manifest.version,
          pending: { version: manifest.version, previous: state.active, dbBackup },
        })
        opts.restart()
        return { restarting: true as const, to: manifest.version }
      }),

    rollback: () =>
      guard(async () => {
        if (!ready()) throw new HttpError(400, 'This install can’t switch versions itself.')
        const state = await readState(opts.dataDir)
        if (state.pending) throw new HttpError(409, 'An update is already in progress.')
        if (!state.active) throw new HttpError(400, 'Nothing to roll back to: this is the image’s own version.')
        const to = state.previous
        // No database restore here: changes made since the update are kept. If the older version can't use the
        // database as it is now, the launcher stays on the newer one and says so.
        await writeState(opts.dataDir, { ...state, active: to, pending: { version: to, previous: state.active, dbBackup: null } })
        opts.restart()
        return { restarting: true as const, to: to ?? image() }
      }),
  }
}
