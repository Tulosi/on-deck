// Export / import of a user's library and settings (docs/ROADMAP.md → Group E).
// Format: JSON, `format: "on-deck-export"`, `version: 1`. Titles are referenced by their source
// (`media_type` + `source` + `source_id`, e.g. movie · tmdb · 438631), so a file works on any On Deck server.
// Left out on purpose: secrets and account links (Plex token, Seerr key, Steam link, calendar / share links,
// push devices), alerts, and cached data (prices, availability), which are re-fetched.
import { data as db } from './data'
import { plainError } from './errors'
import { functionError } from './titleSources'

export const EXPORT_FORMAT = 'on-deck-export'
export const EXPORT_VERSION = 1

/** Tracking fields carried over per title (everything personal about it). */
const ITEM_FIELDS = [
  'owned',
  'owned_locked',
  'progress',
  'progress_locked',
  'verdict',
  'favourite',
  'priority',
  'notes',
  'current_season',
  'current_episode',
  'plex_sync',
  'watch_source',
  'plex_server',
  'notify',
  'season_overrides',
  'episode_overrides',
  'rating_skipped',
  'started_at',
  'completed_at',
  'stalled_at',
  'past_completions',
  'reading',
  'archived_at',
  'created_at',
] as const

/**
 * What a tracking field goes back to when an overwrite import finds it missing from the file (exports leave out empty
 * fields). `created_at` isn't here: a title already in the library keeps its own added date unless the file has one.
 */
const ITEM_DEFAULTS: Record<string, unknown> = {
  owned: false,
  owned_locked: false,
  progress: 'wanted',
  progress_locked: false,
  verdict: null,
  favourite: false,
  priority: null,
  notes: null,
  current_season: null,
  current_episode: null,
  plex_sync: true,
  watch_source: null,
  plex_server: null,
  notify: true,
  season_overrides: {},
  episode_overrides: {},
  rating_skipped: [],
  started_at: null,
  completed_at: null,
  stalled_at: null,
  past_completions: [],
  reading: null,
  archived_at: null,
}

/** History (history_entries) carried with each title. */
const HISTORY_FIELDS = ['kind', 'at', 'verdict', 'favourite', 'rated_at', 'note', 'detail', 'source'] as const

/** Profile settings carried over (no account links). */
const SETTINGS_FIELDS = ['country_code', 'currency', 'streaming_services', 'card_chips', 'alert_settings', 'nav_layout'] as const

export interface TitleRef {
  media_type: 'movie' | 'tv' | 'game' | 'book'
  source: string
  source_id: string
  /** For humans reading the file, and for reporting; not used for matching. */
  title: string
  year: number | null
}

export interface ExportFile {
  format: typeof EXPORT_FORMAT
  version: number
  exported_at: string
  settings: Record<string, unknown>
  items: (Record<string, unknown> & { title: TitleRef })[]
  collections: { name: string; description: string | null; rules: string | null; items: TitleRef[] }[]
}

const refKey = (r: Pick<TitleRef, 'media_type' | 'source' | 'source_id'>) => `${r.media_type}:${r.source}:${r.source_id}`

// ─── Export ────────────────────────────────────────────────────────────────

export async function buildExport(userId: string): Promise<ExportFile> {
  const [items, cols, profile] = await Promise.all([
    db!.items.exportRows(ITEM_FIELDS.join(', '), HISTORY_FIELDS.join(', ')),
    db!.collections.exportRows(),
    db!.profile.read(userId, SETTINGS_FIELDS.join(', ')),
  ])
  const refById = new Map<string, TitleRef>()
  const outItems = ((items ?? []) as unknown as Record<string, unknown>[]).map((row) => {
    const t = row.title as TitleRef
    const ref: TitleRef = { media_type: t.media_type, source: t.source, source_id: t.source_id, title: t.title, year: t.year ?? null }
    refById.set(row.id as string, ref)
    const out: Record<string, unknown> = {}
    for (const f of ITEM_FIELDS) if (row[f] !== null && row[f] !== undefined) out[f] = row[f]
    const history = (row.history as Record<string, unknown>[] | undefined) ?? []
    return { ...out, ...(history.length && { history }), title: ref }
  })
  const outCollections = ((cols ?? []) as unknown as Record<string, unknown>[]).map((c) => ({
    name: c.name as string,
    description: (c.description as string | null) ?? null,
    rules: (c.rules as string | null) ?? null,
    // Smart collections are rebuilt from their rules; hand-picked ones keep their titles in order.
    items:
      c.rules != null
        ? []
        : ((c.collection_items ?? []) as { user_item_id: string; position: number; added_at: string }[])
            .sort((a, b) => a.position - b.position || a.added_at.localeCompare(b.added_at))
            .map((ci) => refById.get(ci.user_item_id))
            .filter((r): r is TitleRef => !!r),
  }))
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: new Date().toISOString(),
    settings: (profile ?? {}) as Record<string, unknown>,
    items: outItems,
    collections: outCollections,
  }
}

export function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ─── Import (merge or overwrite) ───────────────────────────────────────────

/** Reads and checks a file the user picked. Throws a readable message if it isn't an On Deck export. */
export async function readExport(file: File): Promise<ExportFile> {
  let data: unknown
  try {
    data = JSON.parse(await file.text())
  } catch {
    throw new Error('That file isn’t valid JSON.')
  }
  const f = data as Partial<ExportFile>
  if (f?.format !== EXPORT_FORMAT || typeof f.version !== 'number' || !Array.isArray(f.items)) {
    throw new Error('That isn’t an On Deck export file.')
  }
  if (f.version > EXPORT_VERSION) throw new Error('This file is from a newer version of On Deck; update first.')
  return { settings: {}, collections: [], ...f } as ExportFile
}

export type ImportMode = 'merge' | 'overwrite'

export interface ImportReport {
  mode: ImportMode
  added: number
  /** Merge: left as they were. Overwrite: their tracking replaced with the file's. */
  alreadyHad: number
  /** Overwrite only: titles in the library that weren't in the file. */
  removed: number
  collectionsRemoved: number
  failed: { title: string; reason: string }[]
  collectionsCreated: number
  collectionsUpdated: number
  settingsApplied: boolean
  wasEmpty: boolean
}

const ADD_FN: Record<string, (r: TitleRef) => { fn: string; body: Record<string, unknown> }> = {
  tmdb: (r) => ({ fn: 'tmdb', body: { action: 'add', tmdbId: Number(r.source_id), mediaType: r.media_type } }),
  igdb: (r) => ({ fn: 'igdb', body: { action: 'add', igdbId: Number(r.source_id) } }),
  steam: (r) => ({ fn: 'igdb', body: { action: 'add', steamAppId: Number(r.source_id) } }),
  hardcover: (r) => ({ fn: 'hardcover', body: { action: 'add', hardcoverId: Number(r.source_id) } }),
}

/** Titles in the library that an overwrite would remove (not in the file), by source key `media:source:id`. */
export function notInFile(file: ExportFile, libraryKeys: Iterable<string>): string[] {
  const inFile = new Set(file.items.map((it) => refKey(it.title)))
  return [...libraryKeys].filter((k) => !inFile.has(k))
}

/**
 * Brings an export into the signed-in user's library. New titles are looked up (or fetched from their source) and
 * added with their tracking. Settings are replaced only when `replaceSettings`.
 *
 * - `merge` (default): titles already in the library are left exactly as they are. Collections are created, or
 *   topped up when one with the same name exists.
 * - `overwrite`: the library ends up matching the file. Titles in both get the file's tracking (fields the file
 *   leaves out go back to their defaults); titles not in the file are removed. Collections are matched by name:
 *   matches take the file's description, rules and titles (in its order), the rest are created, and collections not
 *   in the file are deleted. Account-linked data the file doesn't carry (Steam playtime, Plex checks) is kept on
 *   titles that stay.
 */
export async function importExport(
  userId: string,
  file: ExportFile,
  opts: { replaceSettings: boolean; mode?: ImportMode; onProgress?: (done: number, total: number) => void },
): Promise<ImportReport> {
  const overwrite = opts.mode === 'overwrite'
  const report: ImportReport = {
    mode: overwrite ? 'overwrite' : 'merge',
    added: 0,
    alreadyHad: 0,
    removed: 0,
    collectionsRemoved: 0,
    failed: [],
    collectionsCreated: 0,
    collectionsUpdated: 0,
    settingsApplied: false,
    wasEmpty: false,
  }

  // What's already in the library (by source reference).
  const mine = await db!.items.titleRefs()
  const itemIdByKey = new Map<string, string>()
  for (const r of (mine ?? []) as unknown as { id: string; title: TitleRef }[]) itemIdByKey.set(refKey(r.title), r.id)
  report.wasEmpty = itemIdByKey.size === 0

  // The same title twice in a file: the first one counts.
  const seen = new Set<string>()
  const fileItems = file.items.filter((it) => !seen.has(refKey(it.title)) && !!seen.add(refKey(it.title)))
  const todo = fileItems.filter((it) => {
    if (itemIdByKey.has(refKey(it.title))) {
      report.alreadyHad++
      return false
    }
    return true
  })

  // Titles that already exist on this server (any user added them), looked up in batches per source.
  const titleIdByKey = new Map<string, string>()
  const bySource = new Map<string, TitleRef[]>()
  for (const it of todo) {
    const k = `${it.title.media_type}|${it.title.source}`
    if (!bySource.has(k)) bySource.set(k, [])
    bySource.get(k)!.push(it.title)
  }
  for (const [k, refs] of bySource) {
    const [media_type, source] = k.split('|')
    for (let i = 0; i < refs.length; i += 100) {
      const ids = refs.slice(i, i + 100).map((r) => r.source_id)
      const found = await db!.titles.findIds(media_type, source, ids).catch(() => [])
      for (const t of found) titleIdByKey.set(`${media_type}:${source}:${t.source_id}`, t.id)
    }
  }

  // Fetch the missing ones from their source, a few at a time.
  let done = 0
  const total = todo.length
  opts.onProgress?.(0, total)
  const missing = todo.filter((it) => !titleIdByKey.has(refKey(it.title)))
  const queue = [...missing]
  const worker = async () => {
    while (queue.length) {
      const it = queue.shift()!
      const add = ADD_FN[it.title.source]
      if (!add) {
        report.failed.push({ title: it.title.title, reason: `unknown source "${it.title.source}"` })
      } else {
        const { fn, body } = add(it.title)
        const { data, error: e } = await db!.functions.invoke(fn, body)
        if (e || !data?.title?.id) {
          // A server whose key for that source isn't set up says so ("Game search isn’t set up on this server yet").
          const why = e ? plainError(await functionError(e), '') : ''
          report.failed.push({ title: it.title.title, reason: why || 'couldn’t be fetched from its source' })
        } else titleIdByKey.set(refKey(it.title), data.title.id as string)
      }
      opts.onProgress?.(++done, total)
    }
  }
  await Promise.all([worker(), worker(), worker()])

  // Overwrite: titles already in the library take the file's tracking. Updated by id, in parallel batches.
  if (overwrite) {
    const existing = fileItems.filter((it) => itemIdByKey.has(refKey(it.title)))
    for (let i = 0; i < existing.length; i += 20) {
      const results = await Promise.all(
        existing.slice(i, i + 20).map((it) => {
          const patch: Record<string, unknown> = { ...ITEM_DEFAULTS }
          for (const f of ITEM_FIELDS) if (it[f] !== undefined) patch[f] = it[f]
          return db!.items
            .patch(itemIdByKey.get(refKey(it.title))!, patch)
            .then(() => true)
            .catch(() => false)
        }),
      )
      results.forEach((ok, j) => {
        if (!ok) report.failed.push({ title: existing[i + j].title.title, reason: 'couldn’t be updated' })
      })
    }
  }

  // Add the library entries, keeping each title's tracking.
  const rows = todo
    .filter((it) => titleIdByKey.has(refKey(it.title)))
    .map((it) => {
      const row: Record<string, unknown> = { user_id: userId, title_id: titleIdByKey.get(refKey(it.title)) }
      for (const f of ITEM_FIELDS) if (it[f] !== undefined) row[f] = it[f]
      return row
    })
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100)
    try {
      report.added += await db!.items.insertMany(chunk)
    } catch (e) {
      chunk.forEach(() => report.failed.push({ title: '(batch)', reason: (e as { message?: string }).message ?? 'failed' }))
    }
  }
  opts.onProgress?.(total, total)

  // Overwrite: remove what the file doesn't have (their collection entries go with them).
  if (overwrite) {
    const fileKeys = new Set(fileItems.map((it) => refKey(it.title)))
    const extra = [...itemIdByKey].filter(([k]) => !fileKeys.has(k)).map(([, id]) => id)
    for (let i = 0; i < extra.length; i += 100) {
      try {
        await db!.items.remove(extra.slice(i, i + 100))
        report.removed += Math.min(100, extra.length - i)
      } catch (e) {
        report.failed.push({ title: '(removing titles not in the file)', reason: (e as { message?: string }).message ?? 'failed' })
      }
    }
  }

  // Refresh the id map (new entries included) for collections.
  const after = await db!.items.titleRefs().catch(() => [])
  itemIdByKey.clear()
  for (const r of (after ?? []) as unknown as { id: string; title: TitleRef }[]) itemIdByKey.set(refKey(r.title), r.id)

  // History: titles added from the file, and (overwrite) titles whose tracking was replaced, take the file's history
  // in place of what adding them just logged.
  const replaced = new Set(todo.map((it) => refKey(it.title)))
  if (overwrite) for (const it of fileItems) replaced.add(refKey(it.title))
  for (const it of fileItems) {
    const id = itemIdByKey.get(refKey(it.title))
    const history = it.history as Record<string, unknown>[] | undefined
    if (!id || !replaced.has(refKey(it.title)) || !Array.isArray(history)) continue
    try {
      await db!.history.replaceForItem(
        id,
        history.map((h) => {
          const r: Record<string, unknown> = {}
          for (const f of HISTORY_FIELDS) if (h[f] !== undefined) r[f] = h[f]
          return r
        }),
      )
    } catch {
      report.failed.push({ title: it.title.title, reason: 'history couldn’t be restored' })
    }
  }

  // Collections: create, or top up a same-named one (overwrite: make it match the file).
  const cols = (await db!.collections.listForMerge()) as unknown as {
    id: string
    name: string
    rules: string | null
    collection_items: { user_item_id: string }[]
  }[]
  const nameKey = (n: string) => n.trim().toLowerCase()
  if (overwrite) {
    const fileNames = new Set((file.collections ?? []).map((c) => nameKey(c.name)))
    for (const x of cols.filter((x) => !fileNames.has(nameKey(x.name)))) {
      const removed = await db!.collections
        .remove(x.id)
        .then(() => true)
        .catch(() => false)
      if (removed) report.collectionsRemoved++
    }
  }
  for (const c of file.collections ?? []) {
    const match = cols.find((x) => nameKey(x.name) === nameKey(c.name))
    let colId = match?.id
    if (match && overwrite) {
      await db!.collections.update(match.id, { description: c.description, rules: c.rules }).catch(() => undefined)
      await db!.collections.replaceItems(match.id, []).catch(() => undefined)
      match.collection_items = []
    }
    const present = new Set((match?.collection_items ?? []).map((x) => x.user_item_id))
    if (!colId) {
      try {
        colId = (await db!.collections.create({ name: c.name, description: c.description, rules: c.rules })).id
      } catch {
        continue
      }
      report.collectionsCreated++
    }
    if (c.rules != null) continue // smart: rebuilt from its rules
    const add = c.items.map((r) => itemIdByKey.get(refKey(r))).filter((id): id is string => !!id && !present.has(id))
    if (add.length) {
      await db!.collections.addItems(colId!, add, present.size).catch(() => undefined)
      if (match) report.collectionsUpdated++
    }
  }

  // Settings.
  if (opts.replaceSettings && file.settings) {
    const patch: Record<string, unknown> = {}
    for (const f of SETTINGS_FIELDS) if (file.settings[f] !== undefined) patch[f] = file.settings[f]
    if (Object.keys(patch).length) {
      report.settingsApplied = await db!.profile
        .update(userId, patch)
        .then(() => true)
        .catch(() => false)
    }
  }
  return report
}
