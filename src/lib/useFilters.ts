import { useMemo } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { getLibrarySearch } from './librarySearch'
import { filtersToParams, parseFilters, type Filters } from './filters'

/**
 * Library filters from the URL, plus a setter that writes them back (each change is a history entry).
 * `smart=<collection id>` (editing a smart collection's rules), `view=list` and `q` (the search box) survive filter
 * changes.
 */
export function useFilters(): [Filters, (next: Filters) => void] {
  const [params, setParams] = useSearchParams()
  const { pathname } = useLocation()
  // Parsed once per URL, so pages can memoise work that depends on the filters.
  const filters = useMemo(() => parseFilters(params), [params])
  return [
    filters,
    (next) => {
      const p = filtersToParams(next)
      const smart = params.get('smart')
      if (smart) p.set('smart', smart)
      const view = params.get('view')
      if (view) p.set('view', view)
      // What's typed in the search box (the Library narrows to it) stays while you change filters: the box's live
      // words on the Library (the address catches up only once you pause typing).
      const q = pathname === '/library' ? getLibrarySearch() : params.get('q')
      if (q) p.set('q', q)
      setParams(p)
    },
  ]
}

/** A smart collection's rules from filters: the Library URL minus grouping and the editing marker. */
export function rulesFrom(f: Filters): string {
  const p = filtersToParams(f)
  p.delete('group')
  p.delete('grouprev')
  p.delete('smart')
  return p.toString()
}
