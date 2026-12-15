import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import clsx from 'clsx'
import { Loader2, Maximize2, Search, X } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { FOCUS_SEARCH } from '../lib/focusSearch'
import { setLibrarySearch } from '../lib/librarySearch'
import { resultKey, type SearchResult } from '../lib/titleSources'
import { useDebounced, useSearch, type SearchType } from '../lib/search'
import {
  isSearchType,
  ResultRow,
  SampleSearch,
  SEARCH_TYPES,
  saveType,
  useSearchTypes,
  savedType,
  SearchResultsBody,
  useAdder,
} from './SearchResults'

/** Full search page URL for a query and type. */
export const fullSearchHref = (q: string, type: SearchType) => `/search?q=${encodeURIComponent(q)}${type !== 'all' ? `&type=${type}` : ''}`

/** "Search your games…": the box's words on the Library, where it narrows what's shown. */
const LIBRARY_PLACEHOLDER: Record<SearchType, string> = {
  all: 'Search your library…',
  movie: 'Search your movies…',
  tv: 'Search your shows…',
  game: 'Search your games…',
  book: 'Search your books…',
}

/**
 * Top-bar search with a type picker (Movies · TV · Games · Books · All). Only the chosen type's source is
 * searched: TMDB for movies / TV, IGDB for PC games, Hardcover for books. The type follows the Library page
 * page you're on (?type=), else your last choice. "Open full results" (or Enter) goes to the full search page.
 *
 * On the Library it searches your library instead: the posters narrow as you type (?q=, forgiving of typos), like a
 * library search in Steam or Spotify. The page links on to the catalogue search for adding something new.
 */
export function SearchBox() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const query = useDebounced(text.trim(), 300)
  const input = useRef<HTMLInputElement>(null)
  const { addStates, add, onDeck, hrefOf, mine } = useAdder()

  // Type: the page's type filter when it has one (Home, Library and Calendar use ?type=; no ?type there means All
  // types, so search covers everything too), otherwise your last pick.
  const { pathname, search } = useLocation()
  const navigateTo = useNavigate()
  const navType = useNavigationType()
  const inLibrary = pathname === '/library'
  // The Library's search (?q=), or null off the Library.
  const pageQ = inLibrary ? (new URLSearchParams(search).get('q') ?? '') : null
  // What the box has written to the address itself, so its own (late) writes aren't read back as new words.
  const written = useRef(new Set<string>())
  const urlTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const wasInLibrary = useRef(false)
  // Words from elsewhere go into the box and the posters: opening a Library link with ?q=, Back/Forward. Leaving the
  // Library empties both.
  useEffect(() => {
    if (pageQ === null) {
      if (wasInLibrary.current) {
        clearTimeout(urlTimer.current)
        written.current.clear()
        setText('')
        setLibrarySearch('')
      }
      wasInLibrary.current = false
      return
    }
    wasInLibrary.current = true
    if (navType === 'REPLACE' && written.current.has(pageQ)) return
    setText(pageQ)
    setLibrarySearch(pageQ)
  }, [pageQ, navType])
  useEffect(() => () => clearTimeout(urlTimer.current), [])
  /**
   * Library: the posters narrow on every key (through the shared value); the address follows once you pause,
   * replacing the entry, so Back doesn't step through each letter. Built from the address as it is then, so a
   * filter changed meanwhile isn't undone.
   */
  const setLibraryQ = (v: string) => {
    setLibrarySearch(v)
    clearTimeout(urlTimer.current)
    urlTimer.current = setTimeout(() => {
      if (!/\/library\/?$/.test(window.location.pathname)) return
      const p = new URLSearchParams(window.location.search)
      if (v.trim()) p.set('q', v)
      else p.delete('q')
      written.current.add(v.trim() ? v : '')
      const next = p.toString()
      navigateTo({ search: next ? `?${next}` : '' }, { replace: true })
    }, 400)
  }
  const filterPage = pathname === '/' || pathname === '/library' || pathname === '/calendar'
  // Several types picked on the page (?type=game,movie): search them all.
  const rawType = new URLSearchParams(search).getAll('type').join(',') || null
  const pageType = rawType?.includes(',') ? 'all' : (rawType ?? (filterPage ? 'all' : null))
  const [type, setTypeState] = useState<SearchType>(() => (isSearchType(pageType) ? pageType : savedType()))
  // Moving to a page with a different type switches to it, set during render so there's no frame with the old one.
  const [seenPageType, setSeenPageType] = useState(pageType)
  if (pageType !== seenPageType) {
    setSeenPageType(pageType)
    if (isSearchType(pageType)) setTypeState(pageType)
  }
  const setType = (t: SearchType) => {
    setTypeState(t)
    saveType(t)
    input.current?.focus()
  }

  const s = useSearch(query, type, 12, mine)
  const current = SEARCH_TYPES.find((t) => t.value === type)!
  const searchTypes = useSearchTypes()

  const close = () => {
    setOpen(false)
    input.current?.blur()
  }
  const openFull = () => {
    if (text.trim().length < 2) return
    close()
    navigate(fullSearchHref(text.trim(), type))
  }

  // Close on a click / tap outside, and whenever you go to another page.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])
  useEffect(() => setOpen(false), [pathname])
  // "/" or ⌘K / Ctrl+K from anywhere jumps to search (not while you're typing in another field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
      const cmdK = e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey
      const slash = e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey
      if (!cmdK && !slash) return
      if (document.querySelector('[aria-modal="true"]')) return // a dialog is open
      e.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    // focusSearch() (the empty Home's and the setup guide's Search button).
    const onAsk = () => {
      input.current?.focus()
      input.current?.select()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener(FOCUS_SEARCH, onAsk)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener(FOCUS_SEARCH, onAsk)
    }
  }, [])

  const hasQuery = text.trim().length >= 2
  const row = (r: SearchResult) => (
    <ResultRow
      key={resultKey(r)}
      result={r}
      onDeck={onDeck.has(resultKey(r))}
      state={addStates[resultKey(r)]}
      onAdd={() => add(r)}
      href={hrefOf(r)}
      onOpen={close}
    />
  )

  return (
    <div
      ref={wrapper}
      className="relative max-w-md flex-1"
      // Focus moving elsewhere (Tab past the end, a shortcut opening a dialog) closes the results; the text stays.
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <label className="flex h-11 items-center gap-2 rounded-md sm:h-9 border border-line bg-surface px-3 text-sm text-muted focus-within:border-accent">
        {s.fetching ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Search className="size-4 shrink-0" />}
        <input
          name="q"
          autoComplete="off"
          ref={input}
          type="search"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (inLibrary) setLibraryQ(e.target.value)
            else setOpen(true)
          }}
          onFocus={() => !inLibrary && setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              // Library: the posters are already narrowed; Enter just puts the keyboard away to see them.
              if (inLibrary) input.current?.blur()
              else openFull()
              return
            }
            if (e.key !== 'Escape') return
            // Library: the first Escape clears and keeps you in the box to type again; the next one leaves it.
            if (inLibrary && text) {
              setText('')
              setLibraryQ('')
              return
            }
            close()
          }}
          placeholder={inLibrary ? LIBRARY_PLACEHOLDER[type] : current.placeholder}
          aria-label={(inLibrary ? LIBRARY_PLACEHOLDER[type] : current.placeholder).replace('…', '')}
          aria-controls={inLibrary ? 'main' : undefined}
          enterKeyHint="search"
          aria-keyshortcuts="/ Meta+K Control+K"
          className="field-bare w-full bg-transparent text-fg outline-none placeholder:text-faint [&::-webkit-search-cancel-button]:appearance-none"
        />
        {text && (
          <button
            type="button"
            onClick={() => {
              setText('')
              if (inLibrary) setLibraryQ('')
              input.current?.focus()
            }}
            aria-label="Clear search"
            className="hit shrink-0 text-muted hover:text-fg"
          >
            <X className="size-4" />
          </button>
        )}
        {/* Keyboard hint, only with a mouse/trackpad and while the box is empty and unfocused. */}
        {!text && !open && (
          <kbd className="hidden shrink-0 rounded border border-line px-1.5 font-mono text-xs text-faint pointer-fine:sm:block">/</kbd>
        )}
      </label>

      {/* Phones: dim the page behind the panel; tapping it closes search. */}
      {/* (Rendered on <body>: the top bar's backdrop blur would otherwise trap a fixed element inside the bar.) */}
      {open &&
        !inLibrary &&
        createPortal(
          <div className="fixed inset-x-0 top-14 bottom-0 z-10 bg-black/60 sm:hidden" onClick={close} aria-hidden="true" />,
          document.body,
        )}
      {open && !inLibrary && (
        <div className="absolute inset-x-0 top-11 z-40 max-h-[70vh] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface shadow-2xl shadow-black/40 max-sm:fixed max-sm:inset-x-3 max-sm:top-14">
          {/* Type picker + close */}
          <div className="sticky top-0 z-10 flex items-center gap-1 border-b border-line bg-surface py-2 pr-2 pl-3">
            <div
              role="radiogroup"
              aria-label="Search for"
              className="flex min-w-0 flex-1 gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
            >
              {searchTypes.map((t) => {
                const Icon = t.icon
                const active = t.value === type
                return (
                  <button
                    key={t.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setType(t.value)}
                    className={clsx(
                      // The quiet raised selection, as on the full search page and the type pills.
                      'flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors sm:px-3',
                      active ? 'border-line bg-raised font-medium text-fg' : 'border-transparent text-muted hover:text-fg',
                    )}
                  >
                    <Icon className="size-3.5 max-sm:hidden" />
                    {t.label}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Close search"
              className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-raised hover:text-fg"
            >
              <X className="size-4" />
            </button>
          </div>

          {!user ? (
            <SampleSearch text={text} type={type} onOpen={close} onAll={() => setType('all')} />
          ) : !hasQuery ? (
            <p className="px-4 py-4 text-sm text-faint">
              Type a title to search {current.label === 'All' ? 'everything' : current.label.toLowerCase()}. Add a year (“dune 2021”) to see
              that year first.
            </p>
          ) : (
            <SearchResultsBody s={s} row={row} onSuggest={(t) => setText(t)} onAll={type !== 'all' ? () => setType('all') : undefined} />
          )}

          {user && (
            <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-2">
              <p className="text-xs text-faint">
                {type === 'game'
                  ? 'PC games from IGDB'
                  : type === 'book'
                    ? 'Books from Hardcover'
                    : type === 'all'
                      ? 'From TMDB, IGDB and Hardcover'
                      : 'From TMDB'}
              </p>
              {user && hasQuery && (
                <button type="button" onClick={openFull} className="flex items-center gap-1.5 text-xs text-accent-ink hover:underline">
                  <Maximize2 className="size-3.5" /> Open full results
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
