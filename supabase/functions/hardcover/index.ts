// Books (Hardcover GraphQL). Caller must be signed in.
//   POST { action: 'search', query }        → up to 12 books (nothing stored)
//   POST { action: 'add', hardcoverId }     → full details, upserted into `titles`; also refreshes a cached book
//   POST { action: 'match', items: [{ key, title, author?, isbn? }] } → for imports from Goodreads / StoryGraph (up to
//                                             10): each item's likely books, best first, and whether the first is sure
//   POST { action: 'extras', hardcoverId }  → "More like this" for a book: the rest of its series, then more by its
//                                             author: { videos: [], similar } (nothing stored)
// Hardcover's terms: server-side only, so the token never reaches the browser. Its token: HARDCOVER_TOKEN (Admin → Services, or the server secret)
// (personal tokens expire — see docs/API-KEYS.md).
import { admin, HttpError, json, requireUser, serve } from '../_shared/http.ts'
import { key } from '../_shared/keys.ts'

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

const API = 'https://api.hardcover.app/v1/graphql'

async function gql(query: string, variables: Json = {}): Promise<Json> {
  const token = (await key('HARDCOVER_TOKEN')).replace(/^Bearer\s+/i, '')
  let res: Response
  try {
    res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: `Bearer ${token}`, 'user-agent': 'OnDeck/1.0' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    throw new HttpError(504, 'hardcover_timeout')
  }
  const body = (await res.json().catch(() => null)) as Json | null
  if (res.status === 401 || res.status === 403) throw new HttpError(502, 'hardcover_token_expired')
  if (!res.ok || !body || body.errors) {
    console.error('hardcover error', res.status, JSON.stringify(body?.errors ?? body).slice(0, 500))
    throw new HttpError(502, 'hardcover_error')
  }
  return body.data
}

/** Search-index fields arrive either as JSON or as JSON-encoded strings. */
const parsed = <T>(v: unknown): T | null => {
  if (typeof v !== 'string') return (v as T) ?? null
  try {
    return JSON.parse(v) as T
  } catch {
    return null
  }
}

const todayIso = () => new Date().toISOString().slice(0, 10)

// ─── Search ────────────────────────────────────────────────────────────────

const limitOf = (v: unknown) => Math.min(40, Math.max(1, Number.isInteger(v) ? (v as number) : 12))

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && w !== 'the')

/**
 * The series the query is most likely about: among the series the matching books belong to, one whose name
 * contains every query word, appearing most often, with the closest name length ("The Dresden Files" beats
 * "Dresden Files: War Cry"). Null when there's no clear series.
 */
function seriesFor(query: string, hits: Json[]): { id: number; name: string } | null {
  const qw = words(query)
  if (qw.length === 0) return null
  const counts = new Map<number, { id: number; name: string; n: number }>()
  for (const d of hits) {
    const fs = d.featured_series as Json | null
    const sr = fs && typeof fs === 'object' ? (fs.series as Json | undefined) : undefined
    if (!sr?.id || !sr.name) continue
    const nw = words(sr.name)
    if (!qw.every((w) => nw.includes(w))) continue
    const cur = counts.get(sr.id) ?? { id: sr.id, name: sr.name, n: 0 }
    cur.n++
    counts.set(sr.id, cur)
  }
  const best = [...counts.values()].sort(
    (a, b) => b.n - a.n || Math.abs(words(a.name).length - qw.length) - Math.abs(words(b.name).length - qw.length),
  )[0]
  return best && best.n >= 2 ? best : null
}

const SERIES_BOOKS = `query SeriesBooks($id: Int!) {
  series_by_pk(id: $id) {
    name
    book_series(where: { featured: { _eq: true }, position: { _is_null: false } }, order_by: { position: desc }, limit: 40) {
      position
      book { id title release_year description pages rating ratings_count image { url } cached_contributors compilation }
    }
  }
}`

/** A series' numbered books, newest first, one per title (editions share a title). */
async function seriesBooks(series: { id: number; name: string }): Promise<Json[]> {
  const data = await gql(SERIES_BOOKS, { id: series.id }).catch(() => null)
  const seen = new Set<string>()
  const out: Json[] = []
  for (const x of (data?.series_by_pk?.book_series ?? []) as Json[]) {
    const bk = x.book as Json
    if (!bk?.title || bk.compilation) continue
    const key = String(bk.title).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const authors = ((parsed<Json[]>(bk.cached_contributors) ?? []) as Json[])
      .filter((c) => !c.contribution || c.contribution === 'Author')
      .map((c) => c.author?.name as string)
      .filter(Boolean)
    out.push({
      mediaType: 'book',
      hardcoverId: Number(bk.id),
      title: bk.title as string,
      year: typeof bk.release_year === 'number' ? bk.release_year : null,
      posterUrl: bk.image?.url ?? null,
      author: authors.slice(0, 2).join(', ') || null,
      series: `${series.name} #${x.position}`,
      rating: typeof bk.rating === 'number' && bk.ratings_count > 0 ? bk.rating : null,
      overview: typeof bk.description === 'string' ? bk.description : null,
      pages: typeof bk.pages === 'number' ? bk.pages : null,
    })
  }
  return out
}

async function search(query: string, limit = 12) {
  return json({ results: await searchResults(query, limit) })
}

async function searchResults(query: string, limit = 12): Promise<Json[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const data = await gql(
    'query Search($q: String!, $n: Int!) { search(query: $q, query_type: "Book", per_page: $n, page: 1) { results } }',
    { q, n: Math.min(50, limit + 5) }, // a few spare: study guides are filtered out below
  )
  const hits = ((data.search?.results?.hits ?? []) as Json[]).map((h) => h.document as Json)
  const titleMatches = hits
    // Study guides and summaries of other books clutter results.
    .filter((d) => !/^(summary|study guide|analysis) (of|and|for)\b/i.test(String(d.title ?? '')))
    .map((d) => ({
      mediaType: 'book',
      hardcoverId: Number(d.id),
      title: d.title as string,
      year: typeof d.release_year === 'number' ? d.release_year : null,
      posterUrl: parsed<Json>(d.image)?.url ?? null,
      author: ((d.author_names ?? []) as string[]).slice(0, 2).join(', ') || null,
      series: ((d.series_names ?? []) as string[])[0] ?? null,
      rating: typeof d.rating === 'number' && d.ratings_count > 0 ? d.rating : null,
      overview: typeof d.description === 'string' ? d.description : null,
      pages: typeof d.pages === 'number' ? d.pages : null,
    }))

  // Searching a series name ("dresden files") also brings in that series' own books, which often don't have the
  // series name in their title (Twelve Months is Dresden Files #18). They go after the top few title matches.
  const series = seriesFor(q, hits)
  const fromSeries = series ? await seriesBooks(series) : []
  const ids = new Set<number>()
  const results = [...titleMatches.slice(0, 3), ...fromSeries.slice(0, 15), ...titleMatches.slice(3)]
    .filter((r) => (ids.has(r.hardcoverId) ? false : (ids.add(r.hardcoverId), true)))
    .slice(0, limit)
  return results
}

// ─── Add / refresh ─────────────────────────────────────────────────────────

const DETAILS = `query Book($id: Int!) {
  books_by_pk(id: $id) {
    id title subtitle description release_date release_year pages rating ratings_count users_count slug
    image { url }
    cached_tags
    cached_contributors
    book_series { position series { name slug } }
  }
}`

async function add(hardcoverId: number) {
  const data = await gql(DETAILS, { id: hardcoverId })
  const b = data.books_by_pk as Json | null
  if (!b) throw new HttpError(404, 'book_not_found')

  const tags = (parsed<Json>(b.cached_tags) ?? {}) as Record<string, { tag: string; count: number }[]>
  const tagNames = (cat: string, n: number) => (tags[cat] ?? []).slice(0, n).map((t) => t.tag)
  const contributors = (parsed<Json[]>(b.cached_contributors) ?? []) as Json[]
  const authors = contributors
    .filter((c) => !c.contribution || c.contribution === 'Author')
    .map((c) => c.author?.name as string)
    .filter(Boolean)
  const series = ((b.book_series ?? []) as Json[]).find((s) => s.series?.name)

  // Release date: Hardcover has exact dates for most books; a future Jan 1 with nothing else is usually a
  // year-only placeholder, so it's shown as just the year.
  const today = todayIso()
  let releaseDate: string | null = b.release_date ?? null
  let precision: 'day' | 'year' | 'tbd' = releaseDate ? 'day' : 'tbd'
  if (!releaseDate && typeof b.release_year === 'number') {
    releaseDate = `${b.release_year}-12-31`
    precision = 'year'
  } else if (releaseDate && releaseDate > today && releaseDate.endsWith('-01-01')) {
    releaseDate = `${releaseDate.slice(0, 4)}-12-31`
    precision = 'year'
  }
  const upcoming = releaseDate ? releaseDate > today : false
  const nowIso = new Date().toISOString()
  const rating = typeof b.rating === 'number' && b.ratings_count > 0 ? Math.round(b.rating * 100) / 100 : null

  const row = {
    media_type: 'book',
    source: 'hardcover',
    source_id: String(b.id),
    title: b.title as string,
    year: releaseDate ? Number(releaseDate.slice(0, 4)) : (b.release_year ?? null),
    cover_url: b.image?.url ?? null,
    backdrop_url: null,
    genres: tagNames('Genre', 6),
    external_ids: { hardcover_id: b.id, hardcover_slug: b.slug ?? null },
    ratings: {
      ...(rating != null ? { hardcover: rating, hardcover_count: b.ratings_count } : {}),
      scores_checked_at: nowIso,
    },
    metadata: {
      overview: b.description ?? null,
      subtitle: b.subtitle ?? null,
      authors,
      pages: b.pages ?? null,
      series: series ? { name: series.series.name, position: series.position ?? null } : null,
      moods: tagNames('Mood', 6),
      readers: b.users_count ?? null,
      hardcover_url: b.slug ? `https://hardcover.app/books/${b.slug}` : null,
      status: upcoming || precision === 'tbd' ? 'Upcoming' : 'Released',
      release_precision: precision,
      release_label: precision === 'year' && releaseDate ? releaseDate.slice(0, 4) : precision === 'tbd' ? 'TBA' : null,
    },
    release_date: releaseDate,
    refreshed_at: nowIso,
  }

  const { data: saved, error } = await admin().from('titles').upsert(row, { onConflict: 'media_type,source,source_id' }).select().single()
  if (error) {
    console.error(error)
    throw new HttpError(500, 'title_save_failed')
  }
  return json({ title: saved })
}

// ─── Matching imports (Goodreads, StoryGraph) ──────────────────────────────

const normTitle = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ') // "(The Expanse, #1)": Goodreads puts the series in the title
    .split(':')[0]
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const BY_ISBN = `query ByIsbn($isbn: String!) {
  editions(where: { _or: [{ isbn_13: { _eq: $isbn } }, { isbn_10: { _eq: $isbn } }] }, limit: 1) {
    book { id title release_year image { url } cached_contributors }
  }
}`

interface BookMatch {
  key: string
  title: string
  author?: string | null
  isbn?: string | null
}

async function matchBook(m: BookMatch) {
  const isbn = (m.isbn ?? '').replace(/[^0-9Xx]/g, '')
  if (isbn.length === 10 || isbn.length === 13) {
    // Errors (most often Hardcover's rate limit) go up to the caller, which marks the book to try again: a failed
    // lookup must never read as "not found".
    const data = await gql(BY_ISBN, { isbn })
    const bk = (data?.editions ?? [])[0]?.book as Json | undefined
    if (bk?.id) {
      const authors = ((parsed<Json[]>(bk.cached_contributors) ?? []) as Json[]).map((c) => c.author?.name).filter(Boolean)
      return {
        key: m.key,
        sure: true,
        candidates: [
          {
            sourceId: String(bk.id),
            mediaType: 'book',
            title: bk.title as string,
            year: typeof bk.release_year === 'number' ? bk.release_year : null,
            posterUrl: bk.image?.url ?? null,
            author: authors.slice(0, 2).join(', ') || null,
          },
        ],
      }
    }
  }
  const q = `${m.title.replace(/\(.*?\)/g, ' ').trim()} ${m.author ?? ''}`.trim()
  const hits = await searchResults(q, 6)
  const candidates = hits.map((r) => ({
    sourceId: String(r.hardcoverId),
    mediaType: 'book',
    title: r.title as string,
    year: r.year ?? null,
    posterUrl: r.posterUrl ?? null,
    author: r.author ?? null,
  }))
  const authorOk = (c: Json) =>
    !m.author ||
    String(c.author ?? '')
      .toLowerCase()
      .includes(m.author.toLowerCase().split(' ').at(-1)!)
  const exact = candidates.filter((c) => normTitle(c.title) === normTitle(m.title) && authorOk(c))
  const sure = exact.length >= 1 && new Set(exact.map((c) => normTitle(c.title))).size === 1
  const best = sure ? exact[0] : null
  return { key: m.key, sure, candidates: (best ? [best, ...candidates.filter((c) => c !== best)] : candidates).slice(0, 4) }
}

const EXTRAS = `query Extras($id: Int!) {
  books_by_pk(id: $id) { id title cached_contributors book_series { series { id name } } }
}`

/** Books have no recommendations source: the rest of the series (in order), then the author's best-known others. */
async function extras(hardcoverId: number) {
  const data = await gql(EXTRAS, { id: hardcoverId })
  const b = data.books_by_pk as Json | null
  if (!b) throw new HttpError(404, 'book_not_found')
  const series = ((b.book_series ?? []) as Json[]).map((x) => x.series as Json).find((x) => x?.id && x.name)
  const author = ((parsed<Json[]>(b.cached_contributors) ?? []) as Json[]).find((c) => !c.contribution || c.contribution === 'Author')
    ?.author?.name as string | undefined
  const [inSeries, byAuthor] = await Promise.all([
    series ? seriesBooks({ id: series.id, name: series.name }).then((xs) => xs.reverse()) : Promise.resolve([]),
    author ? searchResults(author, 20).catch(() => []) : Promise.resolve([]),
  ])
  const sameAuthor = (r: Json) =>
    !!author &&
    String(r.author ?? '')
      .toLowerCase()
      .includes(author.toLowerCase())
  const seen = new Set<number>([Number(b.id)])
  const titles = new Set<string>([String(b.title).toLowerCase()])
  const similar = [...inSeries, ...byAuthor.filter(sameAuthor)]
    .filter((r) => r.posterUrl && !seen.has(r.hardcoverId) && !titles.has(String(r.title).toLowerCase()))
    .filter((r) => (seen.add(r.hardcoverId), titles.add(String(r.title).toLowerCase()), true))
    .slice(0, 12)
    .map((r) => ({
      mediaType: 'book',
      source: 'hardcover',
      sourceId: String(r.hardcoverId),
      title: r.title as string,
      year: r.year ?? null,
      posterUrl: r.posterUrl as string,
      ...(r.series && { note: r.series as string }),
    }))
  return json({ videos: [], similar })
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  await requireUser(req)
  const body = (await req.json().catch(() => null)) as Json | null
  if (body?.action === 'search' && typeof body.query === 'string') return search(body.query, limitOf(body.limit))
  if (body?.action === 'add' && Number.isInteger(body.hardcoverId)) return add(body.hardcoverId)
  if (body?.action === 'extras' && Number.isInteger(body.hardcoverId)) return extras(body.hardcoverId)
  if (body?.action === 'match' && Array.isArray(body.items)) {
    const items = (body.items as Json[])
      .slice(0, 10)
      .filter((m) => typeof m?.key === 'string' && typeof m.title === 'string' && m.title.trim())
      .map((m) => ({
        key: m.key as string,
        title: (m.title as string).trim().slice(0, 300),
        author: typeof m.author === 'string' ? m.author.slice(0, 200) : null,
        isbn: typeof m.isbn === 'string' ? m.isbn : null,
      }))
    // One at a time: Hardcover allows about 60 requests a minute. After a failed lookup the rest aren't tried (it's
    // almost always the rate limit); they come back marked `retry`, and the app sends them again after a pause.
    const results: Json[] = []
    let failed = false
    for (const m of items) {
      if (failed) {
        results.push({ key: m.key, retry: true })
        continue
      }
      try {
        results.push(await matchBook(m))
      } catch {
        failed = true
        results.push({ key: m.key, retry: true })
      }
    }
    return json({ results })
  }
  throw new HttpError(400, 'unknown_action')
})
