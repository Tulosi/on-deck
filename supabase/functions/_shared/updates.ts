// "Is there a newer On Deck?" for a self-hosted server (docs/ADMIN-BUILD-PLAN.md → At 1.0 → Updates). Once a day the
// server asks GitHub for the latest release and keeps the answer; Admin shows it. The request is a plain public
// GET for the latest version: it carries nothing about this install, and it can be turned off in Admin.
// Hosted never runs this (it deploys from the same tag itself): `supported()` is false there.
import { store } from './store.ts'

const RELEASES_OVERRIDE = Deno.env.get('ONDECK_RELEASES_URL')
export const RELEASES_URL = RELEASES_OVERRIDE ?? 'https://api.github.com/repos/Tulosi/on-deck/releases/latest'
export const IMAGE = 'ghcr.io/tulosi/on-deck'
const KEY = 'updates'
const NOTES_MAX = 4000

export interface LatestRelease {
  version: string
  name: string
  notes: string
  url: string
  publishedAt: string | null
  /** The release notes say the in-place update can't be used: the image has to be pulled. */
  imageOnly: boolean
  /** The signed bundle's three files, when the release has them (https only). */
  bundle: { manifest: string; signature: string; archive: string } | null
}

/** What the container's update code offers "Update now" (container/updater.ts). Not set on hosted, which never updates itself. */
export interface Updater {
  /** The facts Admin needs about the running install. */
  status(): Promise<{
    /** Running under the launcher with an image that can take bundles. */
    ready: boolean
    /** The bundle now running (null = the image's own code). */
    running: string | null
    /** Where "Roll back" would go, or null when there is nowhere. */
    rollbackTo: string | null
    lastResult: { at: string; ok: boolean; version: string | null; message: string } | null
    /** Whether the image carries an update key. */
    hasKey: boolean
  }>
  /** Downloads, checks and installs this release, then restarts. Throws a plain-words error when it can't. */
  apply(release: LatestRelease): Promise<{ restarting: true; to: string }>
  rollback(): Promise<{ restarting: true; to: string }>
}

let updater: Updater | null = null
export const setUpdater = (u: Updater | null) => void (updater = u)
export const getUpdater = () => updater

export interface UpdateState {
  enabled: boolean
  checkedAt: string | null
  latest: LatestRelease | null
  /** What went wrong on the last check, in plain words; null when it worked. */
  error: string | null
}

/** Only a self-hosted server (the container sets FUNCTIONS_BASE_URL) checks for updates. */
export const supported = () => !!Deno.env.get('FUNCTIONS_BASE_URL')

/** The running version, or null for a development or unlabelled build, which can't be compared. */
export function currentVersion(): string | null {
  const v = (Deno.env.get('ONDECK_VERSION') ?? '').replace(/^v/, '')
  return parts(v) ? v : null
}

/** "1.3.0", "v1.3.0" or "1.3.0-rc1" → [1, 3, 0]; null when it isn't a version. */
function parts(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(v.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** Is `latest` a higher version than `current`? A pre-release of the same number counts as older. */
export function isNewer(latest: string, current: string): boolean {
  const a = parts(latest)
  const b = parts(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return /-/.test(current) && !/-/.test(latest)
}

/** Asset addresses must be https (the one exception: the same host as a release feed the owner pointed elsewhere, to test). */
function assetUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null
  if (/^https:\/\//.test(url)) return url
  try {
    return RELEASES_OVERRIDE && new URL(url).origin === new URL(RELEASES_OVERRIDE).origin ? url : null
  } catch {
    return null
  }
}

// deno-lint-ignore no-explicit-any
function findBundle(assets: any, version: string): LatestRelease['bundle'] {
  if (!Array.isArray(assets)) return null
  // deno-lint-ignore no-explicit-any
  const url = (name: string) => assetUrl(assets.find((a: any) => a?.name === name)?.browser_download_url)
  const manifest = url(`ondeck-${version}.manifest.json`)
  const signature = url(`ondeck-${version}.manifest.sig`)
  const archive = url(`ondeck-${version}.bundle.gz`)
  return manifest && signature && archive ? { manifest, signature, archive } : null
}

// deno-lint-ignore no-explicit-any
export function parseRelease(raw: any): LatestRelease | null {
  if (!raw || typeof raw !== 'object' || raw.draft || raw.prerelease) return null
  const version = String(raw.tag_name ?? '').replace(/^v/, '')
  if (!parts(version)) return null
  const notes = typeof raw.body === 'string' ? raw.body : ''
  return {
    version,
    name: typeof raw.name === 'string' && raw.name ? raw.name : `On Deck ${version}`,
    notes: notes.length > NOTES_MAX ? `${notes.slice(0, NOTES_MAX)}…` : notes,
    url: typeof raw.html_url === 'string' && /^https:\/\//.test(raw.html_url) ? raw.html_url : '',
    publishedAt: typeof raw.published_at === 'string' ? raw.published_at : null,
    imageOnly: /\[image-only\]/i.test(notes),
    bundle: findBundle(raw.assets, version),
  }
}

/** The latest published release; null when there is none yet. Throws a plain-words error when GitHub can't be reached. */
export async function fetchLatest(doFetch: typeof fetch = fetch): Promise<LatestRelease | null> {
  let res: Response
  try {
    res = await doFetch(RELEASES_URL, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'on-deck-selfhost' },
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new Error('Couldn’t reach GitHub to look for updates.')
  }
  if (res.status === 404) return null
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests right now. It will try again later.')
  if (!res.ok) throw new Error(`GitHub answered ${res.status} when looking for updates.`)
  const release = parseRelease(await res.json().catch(() => null))
  if (!release) throw new Error('GitHub’s answer wasn’t a release On Deck understands.')
  return release
}

export async function readState(): Promise<UpdateState> {
  const saved = ((await store().settings.get(KEY)) ?? {}) as Partial<UpdateState>
  return {
    enabled: saved.enabled !== false,
    checkedAt: saved.checkedAt ?? null,
    latest: saved.latest ?? null,
    error: saved.error ?? null,
  }
}

async function write(state: UpdateState, by: string | null) {
  await store().settings.set(KEY, state, by)
}

export async function setEnabled(enabled: boolean, by: string): Promise<UpdateState> {
  const state = { ...(await readState()), enabled }
  await write(state, by)
  return state
}

/** Looks now and keeps the answer. A failure is kept as the reason, with the last good answer still shown. */
export async function checkNow(by: string | null, doFetch: typeof fetch = fetch): Promise<UpdateState> {
  const before = await readState()
  const checkedAt = new Date().toISOString()
  let state: UpdateState
  try {
    state = { ...before, checkedAt, latest: await fetchLatest(doFetch), error: null }
  } catch (err) {
    state = { ...before, checkedAt, error: (err as Error).message }
  }
  await write(state, by)
  return state
}

const majorOf = (v: string) => parts(v)?.[0] ?? null

/** What Admin shows. */
export async function describe() {
  const state = await readState()
  const current = currentVersion()
  const available = !!(state.latest && current && isNewer(state.latest.version, current))
  const u = updater ? await updater.status() : null
  // "Update now" needs: the update code (not hosted), a bundle on the release, and a release that doesn't need a new image.
  const newImage = !!(state.latest && current && (state.latest.imageOnly || majorOf(state.latest.version) !== majorOf(current)))
  const canApply = !!(u?.ready && u.hasKey && available && state.latest?.bundle && !newImage)
  return {
    supported: supported(),
    enabled: state.enabled,
    current,
    latest: state.latest,
    available,
    checkedAt: state.checkedAt,
    error: state.error,
    pull: state.latest ? `docker pull ${IMAGE}:${state.latest.version}` : null,
    compose: 'docker compose pull && docker compose up -d',
    canApply,
    /** Why the button isn't offered, for a release that is out. */
    applyNote: available && !canApply ? applyNote(u, state.latest, newImage) : null,
    rollbackTo: u?.ready ? u.rollbackTo : null,
    lastResult: u?.lastResult ?? null,
  }
}

function applyNote(
  u: Awaited<ReturnType<NonNullable<typeof updater>['status']>> | null,
  latest: LatestRelease | null,
  newImage: boolean,
): string | null {
  if (!u) return null
  if (!u.ready) return 'This install can’t update itself, so use the command.'
  if (!u.hasKey) return 'This image has no update key, so use the command.'
  if (newImage) return 'This release needs the new image, so use the command.'
  if (!latest?.bundle) return 'This release has no in-app update, so use the command.'
  return null
}
