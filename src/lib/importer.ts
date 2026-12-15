// Steam / GOG / Plex / Jellyfin import pickers (docs/ROADMAP.md → Group F): candidates come from the `importer` function; adding
// goes through each source's normal "add" (so titles are fully fetched), then a library entry with a sensible status.
import { callFn } from './integrations'
import { data as db } from './data'
import type { Progress } from '../types'

export type ImportSource = 'steam' | 'gog' | 'plex' | 'jellyfin'

export interface Candidate {
  key: string
  source: 'igdb' | 'tmdb'
  sourceId: string
  mediaType: 'game' | 'movie' | 'tv'
  title: string
  year: number | null
  poster: string | null
  group: string
  detail: string
  suggested: boolean
  sortValue: number
  /** Steam app id (Steam candidates). */
  appid?: string
  /** GOG product id (GOG candidates). */
  gogId?: string
}

export interface CandidateList {
  candidates: Candidate[]
  /** 'not_linked' (account not linked) or 'private' (Steam game details / GOG profile private). */
  note?: 'not_linked' | 'private'
  /** Steam apps / GOG games with no IGDB match (can't be added). */
  unmatched?: number
}

export const fetchCandidates = (source: ImportSource) => callFn<CandidateList>('importer', { action: source })

/** Ongoing Steam sync (Group F2): games newly found in the user's Steam library, not answered yet. */
export const fetchSteamNew = () => callFn<CandidateList>('importer', { action: 'steam_new' })
/** Marks Steam games as answered so they aren't offered again. */
export const markSteamSeen = (appids: string[]) => callFn<{ ok: boolean }>('importer', { action: 'steam_seen', appids })
/** The same for GOG: games newly found on the user's GOG profile, not answered yet. */
export const fetchGogNew = () => callFn<CandidateList>('importer', { action: 'gog_new' })
/** Marks GOG games as answered so they aren't offered again. */
export const markGogSeen = (ids: string[]) => callFn<{ ok: boolean }>('importer', { action: 'gog_seen', ids })
/** Most recently watched Plex titles not in the library (and not skipped before), newest first. */
export const fetchPlexRecent = () => callFn<CandidateList>('importer', { action: 'plex_recent' })
export const fetchJellyfinRecent = () => callFn<CandidateList>('importer', { action: 'jellyfin_recent' })

/** Dismissed: remembered, so the title isn't offered again (here or in the import picker). */
export async function skipCandidate(userId: string, c: Candidate) {
  await db!.importSkips.skip(userId, [c.key])
}

/** Keys of the titles you skipped. A plain list (not a Set) so it can be kept in the copy saved on this device. */
export async function fetchSkips(): Promise<string[]> {
  return db!.importSkips.list()
}

/** Status for a newly imported title. */
function initialStatus(c: Candidate): { progress: Progress; owned: boolean } {
  // sortValue = minutes played
  if (c.group === 'New on Steam' || c.group === 'New on GOG' || c.group === 'On GOG, not played')
    return { progress: c.sortValue > 0 ? 'in_progress' : 'wanted', owned: true }
  if (c.mediaType === 'game')
    return c.group === 'Steam wishlist' ? { progress: 'wanted', owned: false } : { progress: 'in_progress', owned: true }
  if (c.mediaType === 'movie') return { progress: 'completed', owned: false }
  return { progress: 'in_progress', owned: false } // shows: Plex / Jellyfin sync then sets the episode; Caught up / Watched follow
}

export interface ImportResult {
  added: number
  failed: { key: string; title: string; reason: string }[]
}

/**
 * Adds the chosen titles (3 at a time), then remembers what was left unticked so a later import keeps it
 * unticked. `notChosen` = candidates shown but not picked (titles already in the library excluded).
 */
export async function importCandidates(
  userId: string,
  chosen: Candidate[],
  notChosen: Candidate[],
  onProgress: (done: number, total: number) => void,
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, failed: [] }
  let done = 0
  onProgress(0, chosen.length)
  const queue = [...chosen]
  const worker = async () => {
    while (queue.length) {
      const c = queue.shift()!
      try {
        const { data, error } =
          c.source === 'igdb'
            ? await db!.functions.invoke<{ title?: { id?: string } }>('igdb', { action: 'add', igdbId: Number(c.sourceId) })
            : await db!.functions.invoke<{ title?: { id?: string } }>('tmdb', {
                action: 'add',
                tmdbId: Number(c.sourceId),
                mediaType: c.mediaType,
              })
        if (error || !data?.title?.id) throw new Error('couldn’t be fetched')
        const now = new Date().toISOString()
        const s = initialStatus(c)
        await db!.items.addImported(userId, data.title.id, {
          progress: s.progress,
          owned: s.owned,
          ...(s.progress === 'in_progress' ? { startedAt: now } : {}),
          ...(s.progress === 'completed' ? { completedAt: now } : {}),
        })
        result.added++
      } catch (err) {
        result.failed.push({ key: c.key, title: c.title, reason: err instanceof Error ? err.message : 'failed' })
      }
      onProgress(++done, chosen.length)
    }
  }
  // Two at a time: each add makes several IGDB calls, and IGDB allows about 4 a second.
  await Promise.all([worker(), worker()])

  // Remember choices for next time: unticked → skipped; picked → no longer skipped.
  if (notChosen.length) {
    // Best effort, as before: a failure here doesn't undo the import.
    await db!.importSkips
      .skip(
        userId,
        notChosen.map((c) => c.key),
      )
      .catch(() => undefined)
  }
  if (chosen.length) await db!.importSkips.unskip(chosen.map((c) => c.key)).catch(() => undefined)
  return result
}
