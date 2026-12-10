// The Library's search, part two: while the posters narrow to what you have, titles you don't have yet come from
// the catalogues (TMDB, IGDB, Hardcover) underneath, ready to add, as Plex lists Discover under your libraries and
// Kindle the store under your books. Nothing to switch: one box finds both.
import { Link } from 'react-router-dom'
import { Loader2, Maximize2 } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { resultKey, type SearchResult } from '../lib/library'
import { useDebounced, useSearch, type SearchType } from '../lib/search'
import { plainError } from '../lib/errors'
import { ResultRow, useAdder } from './SearchResults'
import { fullSearchHref } from './SearchBox'

const MAX = 10

/** Where results come from, for "Add from IGDB". */
export function sourceName(type: SearchType): string {
  return type === 'game' ? 'IGDB' : type === 'book' ? 'Hardcover' : type === 'all' ? 'TMDB, IGDB and Hardcover' : 'TMDB'
}

export type AddCandidates = ReturnType<typeof useAddCandidates>

/**
 * Catalogue results for the Library's search that aren't in your library (one you add here stays, marked Added).
 * Searches once you pause typing. Off when signed out (the sample library has no catalogue search).
 */
export function useAddCandidates(q: string, type: SearchType) {
  const { user } = useAuth()
  const query = useDebounced(q.trim(), 300)
  const adder = useAdder()
  const s = useSearch(query, type, 12, adder.mine)
  const enabled = !!user && q.trim().length >= 2
  // Several sources (All): take them in turns, so one doesn't crowd the others out.
  const lists = s.sections.map((sec) => sec.results.filter((r) => !adder.onDeck.has(resultKey(r)) || adder.addStates[resultKey(r)]))
  const list: SearchResult[] = []
  for (let i = 0; list.length < MAX && lists.some((l) => i < l.length); i++)
    for (const l of lists) if (i < l.length && list.length < MAX) list.push(l[i])
  const settling = query !== q.trim() // typed since the last search went out
  const loading = enabled && (settling || s.sections.some((sec) => sec.isLoading))
  const error = s.sections.find((sec) => sec.error)?.error
  return { enabled, list, loading, error, query: q.trim(), type, adder }
}

/** The "Add from IGDB" list under (or, with nothing in your library matching, instead of) the posters. */
export function AddFromSearch({ c, lead }: { c: AddCandidates; lead?: boolean }) {
  const where = sourceName(c.type)
  const { addStates, add, onDeck, hrefOf } = c.adder
  return (
    <section id="add-from-search" aria-labelledby="add-from-search-title" className={lead ? 'max-w-5xl' : 'mt-12 max-w-5xl scroll-mt-32'}>
      <h2 id="add-from-search-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight text-fg">
        {lead ? `Not in your library. Add from ${where}` : `Add from ${where}`}
        {c.loading && <Loader2 className="size-4 animate-spin text-muted" aria-label="Searching" />}
      </h2>
      {c.error && !c.list.length ? (
        <p className="mt-3 text-sm text-bad">{plainError(c.error, 'Search isn’t working right now. Try again in a moment.')}</p>
      ) : !c.list.length ? (
        <p className="mt-3 text-sm text-muted">{c.loading ? `Searching ${where}…` : `Nothing on ${where} matches “${c.query}” either.`}</p>
      ) : (
        <ul className="mt-3 grid overflow-hidden rounded-xl border border-line bg-surface md:grid-cols-2 [&>li]:border-line max-md:[&>li+li]:border-t md:[&>li:nth-child(n+3)]:border-t md:[&>li:nth-child(even)]:border-l">
          {c.list.map((r) => (
            <ResultRow
              key={resultKey(r)}
              result={r}
              onDeck={onDeck.has(resultKey(r))}
              state={addStates[resultKey(r)]}
              onAdd={() => add(r)}
              href={hrefOf(r)}
            />
          ))}
        </ul>
      )}
      <Link to={fullSearchHref(c.query, c.type)} className="mt-3 flex w-fit items-center gap-1.5 text-sm text-accent-ink hover:underline">
        <Maximize2 className="size-3.5" /> All results for “{c.query}”
      </Link>
    </section>
  )
}
