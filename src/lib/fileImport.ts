// Imports from other trackers' export files: Letterboxd (zip or one of its CSVs), IMDb (ratings or watchlist CSV),
// Goodreads and StoryGraph (library CSVs). Everything is read on this device; only titles, years, IMDb ids and ISBNs
// go to the server, to find each one on TMDB or Hardcover. Adding goes through the normal "add" (so titles are fully
// fetched), then the library entry, then History with each dated time through.
import { supabase } from './supabase'
import { callFn } from './integrations'
import { fetchTitle } from './titleSources'
import type { MediaType, Progress, UserItem, Verdict } from '../types'

export type FileService = 'letterboxd' | 'imdb' | 'goodreads' | 'storygraph'

export const SERVICES: Record<
  FileService,
  { name: string; what: string; how: string; accept: string; books: boolean; sample: string; watchlist: string }
> = {
  letterboxd: {
    name: 'Letterboxd',
    what: 'Films: watched dates, ratings, rewatches, likes, watchlist',
    how: 'On letterboxd.com: Settings → Data → Export your data. Choose the zip it downloads.',
    accept: '.zip,.csv',
    books: false,
    sample: 'film',
    watchlist: 'Watchlist, as Want to watch',
  },
  imdb: {
    name: 'IMDb',
    what: 'Movies and shows: ratings and watchlist',
    how: 'On imdb.com: Your ratings (or Your watchlist) → ⋯ → Export. Choose the CSV it gives you; do one, then the other.',
    accept: '.csv',
    books: false,
    sample: 'title',
    watchlist: 'Watchlist, as Want to watch',
  },
  goodreads: {
    name: 'Goodreads',
    what: 'Books: shelves, ratings, date read, rereads, reviews',
    how: 'On goodreads.com: My Books → Import and export → Export library. Choose the CSV it gives you.',
    accept: '.csv',
    books: true,
    sample: 'book',
    watchlist: 'Want to read, as Want to read',
  },
  storygraph: {
    name: 'StoryGraph',
    what: 'Books: read status, ratings, dates read, did-not-finish',
    how: 'On thestorygraph.com: Manage account → Export StoryGraph library. Choose the CSV it emails you.',
    accept: '.csv',
    books: true,
    sample: 'book',
    watchlist: 'To read, as Want to read',
  },
}

export const isFileService = (s: unknown): s is FileService => typeof s === 'string' && s in SERVICES

// ─── Reading the files ─────────────────────────────────────────────────────

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. First row = headers. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const s = text.replace(/^﻿/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()))
  if (!head) return []
  const keys = head.map((h) => h.trim())
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])))
}

/** The files in a zip (stored or deflated), read with the browser's own DecompressionStream: no library needed. */
async function readZip(buf: ArrayBuffer): Promise<Map<string, string>> {
  const v = new DataView(buf)
  const bytes = new Uint8Array(buf)
  let eocd = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  if (eocd < 0) throw new Error('not_a_zip')
  const count = v.getUint16(eocd + 10, true)
  let p = v.getUint32(eocd + 16, true)
  const out = new Map<string, string>()
  const utf8 = new TextDecoder()
  for (let n = 0; n < count && v.getUint32(p, true) === 0x02014b50; n++) {
    const method = v.getUint16(p + 10, true)
    const size = v.getUint32(p + 20, true)
    const nameLen = v.getUint16(p + 28, true)
    const skip = nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
    const local = v.getUint32(p + 42, true)
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    p += 46 + skip
    if (!name.toLowerCase().endsWith('.csv')) continue
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
    const data = bytes.slice(start, start + size)
    if (method === 0) out.set(name, utf8.decode(data))
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      out.set(name, await new Response(stream).text())
    }
  }
  return out
}

// ─── One shape for every service ───────────────────────────────────────────

export interface Watch {
  /** ISO date-time (noon UTC, so the day doesn't shift with time zones). */
  at: string
  /** Stars, 0.5–5. */
  rating?: number
  review?: string
}

export interface FileEntry {
  key: string
  kind: 'movie' | 'tv' | 'any' | 'book'
  title: string
  year?: number
  imdbId?: string
  author?: string
  isbn?: string
  status: Extract<Progress, 'wanted' | 'in_progress' | 'completed' | 'dropped'>
  startedAt?: string
  /** Each time through, oldest first. */
  watches: Watch[]
  /** Overall rating, stars 0.5–5. */
  rating?: number
  /** Letterboxd ♥. */
  loved?: boolean
  review?: string
}

const day = (raw: string | undefined): string | undefined => {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec((raw ?? '').trim())
  if (!m) return undefined
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T12:00:00.000Z`
  return Number.isNaN(Date.parse(iso)) ? undefined : iso
}
const num = (raw: string | undefined) => {
  const n = Number.parseFloat((raw ?? '').trim())
  return Number.isFinite(n) && n > 0 ? n : undefined
}
const yearOf = (raw: string | undefined) => {
  const n = Number.parseInt((raw ?? '').trim(), 10)
  return n > 1800 && n < 2200 ? n : undefined
}
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
const byDate = (a: Watch, b: Watch) => a.at.localeCompare(b.at)

/** Letterboxd: diary (dated watches, a rating each), watched, ratings, likes, reviews and watchlist, joined by film. */
function letterboxd(files: Map<string, string>): FileEntry[] {
  const pick = (name: string) => {
    const hit = [...files.keys()].find((k) => k.toLowerCase().replace(/^.*\//, '') === name && !k.toLowerCase().includes('deleted'))
    // likes/films.csv sits in a folder
    const nested = [...files.keys()].find((k) => k.toLowerCase().endsWith(name) && !k.toLowerCase().includes('deleted'))
    const text = files.get(hit ?? nested ?? '')
    return text ? parseCsv(text) : []
  }
  const films = new Map<string, FileEntry>()
  const film = (r: Record<string, string>) => {
    const key = `${norm(r.Name ?? '')}|${r.Year ?? ''}`
    let f = films.get(key)
    if (!f) {
      f = { key, kind: 'movie', title: r.Name, year: yearOf(r.Year), status: 'completed', watches: [] }
      films.set(key, f)
    }
    return f
  }
  for (const r of pick('diary.csv')) {
    const at = day(r['Watched Date']) ?? day(r.Date)
    if (!r.Name || !at) continue
    film(r).watches.push({ at, rating: num(r.Rating) })
  }
  for (const r of pick('reviews.csv')) {
    if (!r.Name || !r.Review) continue
    const f = film(r)
    const at = day(r['Watched Date']) ?? day(r.Date)
    const w = f.watches.find((x) => x.at === at)
    if (w) w.review = r.Review
    else f.review = r.Review
  }
  for (const r of pick('watched.csv')) {
    if (!r.Name) continue
    const f = film(r)
    // Logged as watched without a diary date: the day it was logged is the best date there is.
    const at = day(r.Date)
    if (!f.watches.length && at) f.watches.push({ at })
  }
  for (const r of pick('ratings.csv')) if (r.Name) film(r).rating = num(r.Rating)
  for (const r of pick('films.csv')) if (r.Name && films.has(`${norm(r.Name)}|${r.Year ?? ''}`)) film(r).loved = true
  for (const r of pick('watchlist.csv')) {
    const key = `${norm(r.Name ?? '')}|${r.Year ?? ''}`
    if (r.Name && !films.has(key))
      films.set(key, { key, kind: 'movie', title: r.Name, year: yearOf(r.Year), status: 'wanted', watches: [] })
  }
  for (const f of films.values()) {
    f.watches.sort(byDate)
    // Last watch's review stands for the film when there's no overall one.
    f.review ??= f.watches.findLast((w) => w.review)?.review
    if (f.rating === undefined) f.rating = f.watches.findLast((w) => w.rating)?.rating
  }
  return [...films.values()]
}

/** A single Letterboxd CSV: which of its files it is, from its columns and name. */
function letterboxdCsv(name: string, rows: Record<string, string>[], text: string): FileEntry[] {
  const lower = name.toLowerCase()
  const head = Object.keys(rows[0] ?? {})
  const as = lower.includes('watchlist')
    ? 'watchlist.csv'
    : head.includes('Review')
      ? 'reviews.csv'
      : head.includes('Watched Date')
        ? 'diary.csv'
        : head.includes('Rating')
          ? 'ratings.csv'
          : lower.includes('films') || lower.includes('likes')
            ? 'films.csv'
            : 'watched.csv'
  const entries = letterboxd(new Map([[as, text]]))
  // Likes on their own (nothing else in the file to join to): read them as watched and loved.
  if (as === 'films.csv')
    return rows
      .filter((r) => r.Name)
      .map((r) => ({
        key: `${norm(r.Name)}|${r.Year ?? ''}`,
        kind: 'movie' as const,
        title: r.Name,
        year: yearOf(r.Year),
        status: 'completed' as const,
        watches: [],
        loved: true,
      }))
  return entries
}

/** IMDb ratings (1–10, halved to stars) or watchlist. Episodes, games and podcasts are left out. */
function imdb(rows: Record<string, string>[]): FileEntry[] {
  const out: FileEntry[] = []
  for (const r of rows) {
    const type = (r['Title Type'] ?? '').toLowerCase().replace(/\s+/g, '')
    if (!r.Const || !r.Title || /episode|game|podcast/.test(type)) continue
    const kind = /series|mini/.test(type) ? 'tv' : type ? 'movie' : 'any'
    const rating = num(r['Your Rating'])
    const at = day(r['Date Rated'])
    out.push({
      key: r.Const,
      kind,
      title: r.Title,
      year: yearOf(r.Year),
      imdbId: r.Const,
      status: rating ? 'completed' : 'wanted',
      rating: rating ? rating / 2 : undefined,
      watches: rating && at ? [{ at }] : [],
      review: r.Description || undefined,
    })
  }
  return out
}

/** Goodreads ISBNs come wrapped as ="0123456789". */
const isbnOf = (...raw: (string | undefined)[]) =>
  raw.map((s) => (s ?? '').replace(/[^0-9Xx]/g, '')).find((s) => s.length === 13 || s.length === 10)

const GOODREADS_DNF = /did-?not-?finish|dnf|abandon|gave-?up/

function goodreads(rows: Record<string, string>[]): FileEntry[] {
  return rows
    .filter((r) => r.Title)
    .map((r) => {
      const shelf = (r['Exclusive Shelf'] ?? '').toLowerCase()
      const shelves = `${shelf} ${(r.Bookshelves ?? '').toLowerCase()}`
      const status: FileEntry['status'] =
        shelf === 'read' ? 'completed' : shelf === 'currently-reading' ? 'in_progress' : GOODREADS_DNF.test(shelves) ? 'dropped' : 'wanted'
      const read = day(r['Date Read'])
      const added = day(r['Date Added'])
      const rating = num(r['My Rating'])
      // Goodreads keeps one date per book: the latest read. Rereads before it have no date and aren't listed.
      const watches: Watch[] = status === 'completed' ? [{ at: read ?? added ?? new Date().toISOString(), rating }] : []
      return {
        key: r['Book Id'] || `${norm(r.Title)}|${norm(r.Author ?? '')}`,
        kind: 'book' as const,
        title: r.Title,
        author: r.Author || undefined,
        isbn: isbnOf(r.ISBN13, r.ISBN),
        year: yearOf(r['Original Publication Year']) ?? yearOf(r['Year Published']),
        status,
        startedAt: status === 'in_progress' ? added : undefined,
        watches,
        rating,
        review: r['My Review']?.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '') || undefined,
      }
    })
}

function storygraph(rows: Record<string, string>[]): FileEntry[] {
  return rows
    .filter((r) => r.Title)
    .map((r) => {
      const s = (r['Read Status'] ?? '').toLowerCase()
      const status: FileEntry['status'] =
        s === 'read' ? 'completed' : s === 'currently-reading' ? 'in_progress' : s === 'did-not-finish' ? 'dropped' : 'wanted'
      const rating = num(r['Star Rating'])
      // "2023/01/05-2023/01/20, 2024/03/01-2024/03/09": each time through, start-end (either may be missing).
      const runs = (r['Dates Read'] ?? '')
        .split(',')
        .map((x) => x.split('-').map((d) => day(d)))
        .filter((x) => x[0] || x[1])
      let watches: Watch[] = runs.filter(([, end]) => end).map(([, end]) => ({ at: end! }))
      if (!watches.length && status === 'completed') {
        const at = day(r['Last Date Read']) ?? day(r['Date Added'])
        if (at) watches = [{ at }]
      }
      watches.sort(byDate)
      if (watches.length) watches[watches.length - 1].rating = rating
      const lastRun = runs.at(-1)
      return {
        key: r['ISBN/UID'] || `${norm(r.Title)}|${norm(r.Authors ?? '')}`,
        kind: 'book' as const,
        title: r.Title,
        author: (r.Authors ?? '').split(',')[0]?.trim() || undefined,
        isbn: isbnOf(r['ISBN/UID']),
        status,
        startedAt: lastRun?.[0] ?? (status === 'in_progress' ? day(r['Date Added']) : undefined),
        watches,
        rating,
        review: r.Review?.replace(/<[^>]+>/g, '') || undefined,
      }
    })
}

export interface ReadResult {
  service: FileService
  entries: FileEntry[]
}

/** Reads an export file and says which service it came from (by its columns, not its name). */
export async function readExport(file: File): Promise<ReadResult> {
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf.slice(0, 4))
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const files = await readZip(buf)
    if (![...files.keys()].some((k) => /(diary|watched|ratings|watchlist)\.csv$/i.test(k))) throw new Error('unknown_file')
    return { service: 'letterboxd', entries: letterboxd(files) }
  }
  const text = new TextDecoder().decode(buf)
  const rows = parseCsv(text)
  const cols = new Set(Object.keys(rows[0] ?? {}))
  if (cols.has('Letterboxd URI')) return { service: 'letterboxd', entries: letterboxdCsv(file.name, rows, text) }
  if (cols.has('Const')) return { service: 'imdb', entries: imdb(rows) }
  if (cols.has('Exclusive Shelf')) return { service: 'goodreads', entries: goodreads(rows) }
  if (cols.has('Read Status')) return { service: 'storygraph', entries: storygraph(rows) }
  throw new Error(rows.length ? 'unknown_file' : 'empty_file')
}

// ─── Ratings ───────────────────────────────────────────────────────────────

export type Band = 'top' | 'good' | 'mid' | 'low'
export type Rating = 'favourite' | 'liked' | 'none' | 'disliked'
export type RatingMap = Record<Band, Rating>

export const DEFAULT_MAP: RatingMap = { top: 'favourite', good: 'liked', mid: 'none', low: 'disliked' }
export const BAND_LABEL: Record<Band, string> = { top: '★★★★★ or ♥', good: '★★★½ – ★★★★½', mid: '★★½ – ★★★', low: '★★ and under' }
/** IMDb rates out of 10: the same bands, in its own numbers. */
export const IMDB_BAND_LABEL: Record<Band, string> = { top: '10', good: '7 – 9', mid: '5 – 6', low: '4 and under' }
export const RATING_LABEL: Record<Rating, string> = {
  favourite: 'All-time favourite',
  liked: 'Liked it',
  none: 'No rating',
  disliked: 'Didn’t like it',
}

export function bandOf(stars: number | undefined, loved = false): Band | undefined {
  if (loved || (stars ?? 0) >= 5) return 'top'
  if (!stars) return undefined
  return stars >= 3.5 ? 'good' : stars >= 2.5 ? 'mid' : 'low'
}

export function ratingOf(map: RatingMap, stars: number | undefined, loved?: boolean): { verdict: Verdict | null; favourite: boolean } {
  const band = bandOf(stars, loved)
  const r = band ? map[band] : 'none'
  return { verdict: r === 'none' ? null : r === 'favourite' ? 'liked' : r, favourite: r === 'favourite' }
}

export const stars = (n: number) => '★'.repeat(Math.floor(n)) + (n % 1 >= 0.5 ? '½' : '')

// ─── Matching ──────────────────────────────────────────────────────────────

export interface MatchCandidate {
  sourceId: string
  mediaType: MediaType
  title: string
  year: number | null
  posterUrl: string | null
  author?: string | null
}

export interface MatchResult {
  sure: boolean
  candidates: MatchCandidate[]
}

export const candidateKey = (c: MatchCandidate) => `${c.mediaType}:${c.mediaType === 'book' ? 'hardcover' : 'tmdb'}:${c.sourceId}`

/** Kept for the session: going back and choosing the same file again doesn't search again. */
const seen = new Map<string, MatchResult>()
const seenKey = (e: FileEntry) => [e.kind, e.imdbId, e.isbn, norm(e.title), e.year, e.author && norm(e.author)].join('|')

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function withRetry<T>(run: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await run()
    } catch (err) {
      if (i >= tries - 1) throw err
      await wait(2000 * 2 ** i)
    }
  }
}

/**
 * Finds every entry on TMDB (films and shows, 25 per call) or Hardcover (books, 10 per call, paced to its limit of
 * about 60 lookups a minute; roughly 30 books a minute). `onResult` is called as each batch comes back, so the list fills in as it goes.
 */
export async function matchEntries(
  entries: FileEntry[],
  onResult: (found: Map<string, MatchResult>, done: number) => void,
  signal: AbortSignal,
): Promise<void> {
  const books = entries[0]?.kind === 'book'
  const size = books ? 10 : 25
  const todo: FileEntry[] = []
  const known = new Map<string, MatchResult>()
  for (const e of entries) {
    const hit = seen.get(seenKey(e))
    if (hit) known.set(e.key, hit)
    else todo.push(e)
  }
  let done = known.size
  if (known.size) onResult(known, done)
  const tries = new Map<string, number>()
  while (todo.length) {
    if (signal.aborted) return
    const batch = todo.splice(0, size)
    const started = Date.now()
    const body = books
      ? { action: 'match', items: batch.map((e) => ({ key: e.key, title: e.title, author: e.author, isbn: e.isbn })) }
      : { action: 'match', items: batch.map((e) => ({ key: e.key, title: e.title, year: e.year, imdbId: e.imdbId, kind: e.kind })) }
    const data = await withRetry(() =>
      callFn<{ results: ({ key: string; retry?: boolean } & MatchResult)[] }>(books ? 'hardcover' : 'tmdb', body, signal),
    ).catch((err) => {
      if (signal.aborted) return { results: [] }
      throw err
    })
    const found = new Map<string, MatchResult>()
    const byKey = new Map(batch.map((e) => [e.key, e]))
    let retried = false
    for (const r of data.results) {
      const e = byKey.get(r.key)
      // A lookup that failed (a rate limit, a timeout) goes to the back of the queue, up to 4 tries, so it never
      // shows as "not found" just because the server was busy.
      if (r.retry) {
        const n = (tries.get(r.key) ?? 0) + 1
        tries.set(r.key, n)
        if (e && n < 4) {
          todo.push(e)
          retried = true
          byKey.delete(r.key)
          continue
        }
        throw new Error('match_failed')
      }
      const res = { sure: r.sure, candidates: r.candidates }
      found.set(r.key, res)
      if (e) seen.set(seenKey(e), res)
      byKey.delete(r.key)
    }
    // Anything the server dropped (a blank title, say) counts as not found.
    for (const k of byKey.keys()) found.set(k, { sure: false, candidates: [] })
    done += found.size
    onResult(found, done)
    if (!todo.length) break
    // Hardcover allows about 60 lookups a minute and a book can take two (ISBN, then a search): 10 books per 21
    // seconds stays under it. After a rate limit, wait a full minute.
    const pause = retried ? 60_000 : books ? 21_000 : 0
    await wait(Math.max(0, pause - (Date.now() - started)))
  }
}

// ─── Importing ─────────────────────────────────────────────────────────────

export interface ImportOptions {
  /** Every dated time through goes into History (off: only the latest finish is kept). */
  dates: boolean
  /** Watchlist / to-read come over as Want to. */
  wanted: boolean
  /** Reviews go into Notes. */
  notes: boolean
  map: RatingMap
}

export interface Plan {
  entry: FileEntry
  pick: MatchCandidate
  existing?: UserItem
}

const sameDay = (a: string, b: string) => a.slice(0, 10) === b.slice(0, 10)

/** Dates a title in the library doesn't have yet. */
export function newWatches(entry: FileEntry, item: UserItem): Watch[] {
  const have = [item.completedAt, ...(item.pastCompletions ?? [])].filter((d): d is string => !!d)
  return entry.watches.filter((w) => !have.some((d) => sameDay(d, w.at)))
}

/** What an import will do to a title already in the library, in words ("adds 2 watches and a rating"). */
export function updateSummary(plan: Plan, opts: ImportOptions, finished: string): string | null {
  const item = plan.existing!
  const added = opts.dates ? newWatches(plan.entry, item).length : 0
  const rating = !item.verdict && !item.favourite && ratingOf(opts.map, plan.entry.rating, plan.entry.loved).verdict
  const note = opts.notes && !item.notes && plan.entry.review
  const parts = [
    added ? `${added} ${finished.toLowerCase()} ${added === 1 ? 'date' : 'dates'}` : '',
    rating ? 'a rating' : '',
    note ? 'a note' : '',
  ].filter(Boolean)
  return parts.length ? `adds ${parts.join(' and ').replace(/ and (?=.* and )/, ', ')}` : null
}

export interface FileImportResult {
  added: number
  updated: number
  failed: { key: string; title: string; reason: string }[]
  /** What Undo this import takes back. */
  undo: ImportUndo
}

/** Titles the import added, what it changed on titles already there (their earlier values), and dates it added. */
export interface ImportUndo {
  addedIds: string[]
  updated: { id: string; before: Record<string, unknown> }[]
  entryIds: string[]
}

type HistoryRow = {
  item_id: string
  kind: 'started' | 'finished' | 'dropped'
  at: string
  verdict: Verdict | null
  favourite: boolean
  note: string | null
  source: 'import'
}

async function importNew(userId: string, plan: Plan, opts: ImportOptions, undo: ImportUndo) {
  const db = supabase!
  const { entry: e, pick } = plan
  const title = await withRetry(
    () =>
      fetchTitle(
        pick.mediaType === 'book'
          ? { mediaType: 'book', hardcoverId: Number(pick.sourceId) }
          : { mediaType: pick.mediaType, tmdbId: Number(pick.sourceId) },
      ),
    3,
  )
  const watches = opts.dates ? e.watches : e.watches.slice(-1)
  const last = watches.at(-1)
  const overall = ratingOf(opts.map, e.rating, e.loved)
  const finishes = watches.map((w) => w.at)
  const completed = e.status === 'completed'
  const now = new Date().toISOString()
  const { data: row, error } = await db
    .from('user_items')
    .upsert(
      {
        user_id: userId,
        title_id: title.id,
        progress: e.status,
        // A rating on something not finished (a did-not-finish, say) still says how it went.
        verdict: e.status === 'wanted' ? null : overall.verdict,
        favourite: e.status !== 'wanted' && overall.favourite,
        notes: opts.notes ? (e.review ?? null) : null,
        started_at: e.startedAt ?? (e.status === 'in_progress' ? now : null),
        completed_at: completed ? (last?.at ?? now) : null,
        past_completions: completed ? finishes.slice(0, -1) : finishes,
        last_activity_at: last?.at ?? e.startedAt ?? null,
      },
      { onConflict: 'user_id,title_id', ignoreDuplicates: true },
    )
    .select('id')
    .maybeSingle()
  if (error) throw error
  // Already there (added since the review started): leave it be.
  if (!row) return false
  undo.addedIds.push(row.id as string)

  // The status trigger logged today's date; the file knows the real ones.
  await db.from('history_entries').delete().eq('item_id', row.id).eq('source', 'app')
  const entries: HistoryRow[] = []
  const base = { item_id: row.id as string, source: 'import' as const }
  if (e.startedAt) entries.push({ ...base, kind: 'started', at: e.startedAt, verdict: null, favourite: false, note: null })
  watches.forEach((w, i) => {
    const latest = i === watches.length - 1
    const r = latest ? overall : ratingOf(opts.map, w.rating)
    entries.push({
      ...base,
      kind: 'finished',
      at: w.at,
      verdict: r.verdict,
      favourite: r.favourite,
      note: opts.notes && !latest ? (w.review ?? null) : null,
    })
  })
  if (e.status === 'dropped')
    entries.push({ ...base, kind: 'dropped', at: e.startedAt ?? now, verdict: null, favourite: false, note: null })
  if (e.status === 'in_progress' && !e.startedAt)
    entries.push({ ...base, kind: 'started', at: now, verdict: null, favourite: false, note: null })
  if (entries.length) {
    const { error: he } = await db.from('history_entries').insert(entries)
    if (he) throw he
  }
  return true
}

/** Already in the library: new dates, and a rating or note only where there isn't one. Nothing is overwritten. */
async function importExisting(plan: Plan, opts: ImportOptions, undo: ImportUndo) {
  const db = supabase!
  const item = plan.existing!
  const e = plan.entry
  const fresh = opts.dates ? newWatches(e, item) : []
  const overall = ratingOf(opts.map, e.rating, e.loved)
  const patch: Record<string, unknown> = {}
  if (fresh.length) {
    const past = [...(item.pastCompletions ?? []), ...fresh.map((w) => w.at)]
    // The latest finish stays the one the library has (completed_at), unless this item has none yet.
    patch.past_completions = [...new Set(past)].sort()
  }
  if (!item.verdict && !item.favourite && (overall.verdict || overall.favourite)) Object.assign(patch, overall)
  if (opts.notes && !item.notes && e.review) patch.notes = e.review
  if (!Object.keys(patch).length) return false
  const { error } = await db.from('user_items').update(patch).eq('id', item.id)
  if (error) throw error
  undo.updated.push({
    id: item.id,
    before: Object.fromEntries(
      Object.keys(patch).map((k) => [
        k,
        k === 'past_completions'
          ? (item.pastCompletions ?? [])
          : k === 'verdict'
            ? (item.verdict ?? null)
            : k === 'favourite'
              ? !!item.favourite
              : (item.notes ?? null),
      ]),
    ),
  })
  if (fresh.length) {
    const { data: added, error: he } = await db
      .from('history_entries')
      .insert(
        fresh.map((w) => {
          const r = ratingOf(opts.map, w.rating)
          return {
            item_id: item.id,
            kind: 'finished',
            at: w.at,
            verdict: r.verdict,
            favourite: r.favourite,
            note: opts.notes ? (w.review ?? null) : null,
            source: 'import',
          }
        }),
      )
      .select('id')
    if (he) throw he
    undo.entryIds.push(...(added ?? []).map((r) => r.id as string))
  }
  return true
}

/** Takes an import back: removes the titles it added (their history goes with them) and restores the rest. */
export async function undoImport(undo: ImportUndo): Promise<void> {
  const db = supabase!
  const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / 100) }, (_, i) => xs.slice(i * 100, i * 100 + 100))
  for (const ids of chunks(undo.entryIds)) {
    const { error } = await db.from('history_entries').delete().in('id', ids)
    if (error) throw error
  }
  for (const u of undo.updated) {
    const { error } = await db.from('user_items').update(u.before).eq('id', u.id)
    if (error) throw error
  }
  for (const ids of chunks(undo.addedIds)) {
    const { error } = await db.from('user_items').delete().in('id', ids)
    if (error) throw error
  }
}

/** Adds and updates, two at a time (each new title is fetched in full first). */
export async function runImport(
  userId: string,
  plans: Plan[],
  opts: ImportOptions,
  onProgress: (done: number, total: number) => void,
): Promise<FileImportResult> {
  const result: FileImportResult = { added: 0, updated: 0, failed: [], undo: { addedIds: [], updated: [], entryIds: [] } }
  const queue = [...plans]
  let done = 0
  onProgress(0, plans.length)
  const worker = async () => {
    while (queue.length) {
      const plan = queue.shift()!
      try {
        if (plan.existing) result.updated += (await importExisting(plan, opts, result.undo)) ? 1 : 0
        else result.added += (await importNew(userId, plan, opts, result.undo)) ? 1 : 0
      } catch (err) {
        result.failed.push({ key: plan.entry.key, title: plan.entry.title, reason: err instanceof Error ? err.message : 'failed' })
      }
      onProgress(++done, plans.length)
    }
  }
  await Promise.all([worker(), worker()])
  return result
}
