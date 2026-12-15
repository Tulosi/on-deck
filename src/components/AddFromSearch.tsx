// The Library's search, part two: while the posters narrow to what you have, titles you don't have yet come from
// the catalogues (TMDB, IGDB, Hardcover) underneath, ready to add, as Plex lists Discover under your libraries and
// Kindle the store under your books. Nothing to switch: one box finds both.
import { useState, type Ref } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Loader2, Search } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { resultKey, type SearchResult } from '../lib/titleSources'
import { parseQuery, useDebounced, useSearch, type SearchType } from '../lib/search'
import { titleMatcher, words } from '../lib/fuzzy'
import { plainError } from '../lib/errors'
import { ResultRow, useAdder } from './SearchResults'
import { fullSearchHref } from './SearchBox'

/** Rows at first; "Show more" goes to MAX. Your own posters stay the main thing. */
const FIRST = 5
const MAX = 10

/** Where results come from, for "Add from IGDB". */
export function sourceName(type: SearchType): string {
  return type === 'game' ? 'IGDB' : type === 'book' ? 'Hardcover' : type === 'all' ? 'TMDB, IGDB and Hardcover' : 'TMDB'
}

export type AddCandidates = ReturnType<typeof useAddCandidates>

/** One entry per work: Hardcover lists editions, TMDB the odd duplicate. */
const sameWork = (r: SearchResult) => `${r.mediaType}|${words(r.title).join(' ')}|${r.year ?? ''}|${r.author ?? ''}`

/**
 * Catalogue results for the Library's search that aren't in your library (one you add here stays, marked Added).
 * Searches once you pause typing. Off when signed out (the sample library has no catalogue search).
 * Only results the typed words actually find (the catalogues also return loose relatives: "light no" brought back
 * Sid the Science Kid), with the same forgiving matching as your posters; near misses only when nothing else matches.
 */
export function useAddCandidates(q: string, type: SearchType) {
  const { user } = useAuth()
  const query = useDebounced(q.trim(), 300)
  const adder = useAdder()
  const s = useSearch(query, type, 12, adder.mine)
  const enabled = !!user && q.trim().length >= 2
  const match = titleMatcher(parseQuery(query).text)
  const keep = (r: SearchResult) => !adder.onDeck.has(resultKey(r)) || !!adder.addStates[resultKey(r)]
  const pick = (near: boolean) =>
    s.sections.map((sec) => ({
      title: sec.title,
      results: sec.results.filter((r) => keep(r) && (!match || match([r.title, r.author], near))),
    }))
  let lists = pick(false)
  if (!lists.some((l) => l.results.length)) lists = pick(true)
  // Several sources (All): take them in turns, so one doesn't crowd the others out. One row per work.
  const seen = new Set<string>()
  const list: { r: SearchResult; group: string }[] = []
  for (let i = 0; list.length < MAX && lists.some((l) => i < l.results.length); i++)
    for (const l of lists) {
      const r = l.results[i]
      if (!r || list.length >= MAX || seen.has(sameWork(r))) continue
      seen.add(sameWork(r))
      list.push({ r, group: l.title })
    }
  // Typed since the last search went out: what's listed is for the old words.
  const settling = enabled && query !== q.trim()
  const loading = enabled && (settling || s.sections.some((sec) => sec.isLoading))
  const error = s.sections.find((sec) => sec.error)?.error
  return { enabled, list, loading, settling, error, query: q.trim(), type, adder }
}

/**
 * The "Add from IGDB" list under (or, with nothing in your library matching, instead of) the posters.
 * `headingRef`: the "↓ to add" jump moves focus here.
 */
export function AddFromSearch({ c, lead, headingRef }: { c: AddCandidates; lead?: boolean; headingRef?: Ref<HTMLHeadingElement> }) {
  const where = sourceName(c.type)
  const { addStates, add, onDeck, hrefOf } = c.adder
  // "Show more" holds for one search; new words start short again.
  const [more, setMore] = useState<string | null>(null)
  const expanded = more === c.query
  const shown = c.list.slice(0, expanded ? MAX : FIRST)
  // Under All: grouped by type, in the order the sources come, each with its own heading.
  const groups: { title: string; rows: SearchResult[] }[] = []
  for (const { r, group } of shown) {
    const g = groups.find((x) => x.title === group)
    if (g) g.rows.push(r)
    else groups.push({ title: group, rows: [r] })
  }
  const grouped = groups.length > 1
  return (
    <section id="add-from-search" aria-labelledby="add-from-search-title" className={lead ? 'max-w-5xl' : 'mt-12 max-w-5xl scroll-mt-32'}>
      <h2
        id="add-from-search-title"
        ref={headingRef}
        tabIndex={-1}
        className="flex scroll-mt-32 items-center gap-2 text-lg font-semibold tracking-tight text-balance text-fg"
      >
        Add from {where}
        {c.loading && <Loader2 className="size-4 animate-spin text-muted" aria-hidden />}
      </h2>
      {c.error && !c.list.length ? (
        <p className="mt-3 text-sm text-bad">{plainError(c.error, 'Search isn’t working right now. Try again in a moment.')}</p>
      ) : !c.list.length ? (
        <p className="mt-3 text-sm text-muted" role="status">
          {c.loading ? `Searching ${where}…` : `Nothing on ${where} matches “${c.query}” either.`}
        </p>
      ) : (
        // While you're still typing, the rows are for the old words: dimmed and out of reach, so a tap can't add
        // something you've moved on from.
        <div aria-busy={c.settling} inert={c.settling} className={clsx('transition-opacity duration-150', c.settling && 'opacity-40')}>
          {groups.map((g) => (
            <div key={g.title} className={grouped ? 'mt-4' : 'mt-3'}>
              {grouped && <h3 className="mb-2 text-sm font-medium text-muted">{g.title}</h3>}
              <ul className="grid grid-cols-1 overflow-hidden rounded-xl border border-line bg-surface md:grid-cols-2 [&>li]:min-w-0 [&>li]:border-line max-md:[&>li+li]:border-t md:[&>li:nth-child(n+3)]:border-t md:[&>li:nth-child(even)]:border-l">
                {g.rows.map((r) => (
                  <ResultRow
                    key={resultKey(r)}
                    result={r}
                    onDeck={onDeck.has(resultKey(r))}
                    state={addStates[resultKey(r)]}
                    onAdd={() => add(r)}
                    href={hrefOf(r)}
                    quiet
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        {!expanded && c.list.length > FIRST && !c.settling && (
          <button type="button" onClick={() => setMore(c.query)} className="hit text-accent-ink hover:underline">
            Show {c.list.length - FIRST} more
          </button>
        )}
        <Link to={fullSearchHref(c.query, c.type)} className="hit flex w-fit items-center gap-1.5 text-accent-ink hover:underline">
          <Search className="size-3.5" aria-hidden /> All results for “{c.query}”
        </Link>
      </div>
    </section>
  )
}
