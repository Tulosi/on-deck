import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { BookOpen, Check, Clapperboard, FileUp, Loader2, Search, X } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import { BackToGuide, GUIDE, useCountForGuide, useFromGuide } from '../components/GuideReturn'
import { labelClass } from '../components/trackingParts'
import { useAuth } from '../lib/auth'
import { historyKey } from '../lib/history'
import { libraryKey, useItems } from '../lib/library'
import { searchBooks, searchTmdb, type SearchResult } from '../lib/titleSources'
import { usePageTitle } from '../lib/usePageTitle'
import {
  BAND_LABEL,
  IMDB_BAND_LABEL,
  DEFAULT_MAP,
  RATING_LABEL,
  SERVICES,
  candidateKey,
  isFileService,
  matchEntries,
  readExport,
  runImport,
  undoImport,
  stars,
  updateSummary,
  type Band,
  type FileEntry,
  type FileImportResult,
  type FileService,
  type ImportOptions,
  type MatchCandidate,
  type MatchResult,
  type Plan,
  type Rating,
} from '../lib/fileImport'
import { toast } from '../lib/toast'
import { plainError } from '../lib/errors'
import type { UserItem } from '../types'

const card = 'rounded-lg border border-line bg-surface'
const toolButton = 'flex h-9 items-center rounded-md border border-line px-3 text-xs text-fg hover:border-accent'
const PAGE = 150

type State = 'pending' | 'match' | 'check' | 'missing' | 'have'
const FILTERS: { id: 'all' | State; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'match', label: 'Matched' },
  { id: 'check', label: 'Check these' },
  { id: 'missing', label: 'Not found' },
  { id: 'have', label: 'Already in library' },
]

const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const fmtMonth = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })

const readError = (err: unknown) => {
  const code = err instanceof Error ? err.message : ''
  return code === 'unknown_file' || code === 'not_a_zip'
    ? 'That doesn’t look like an export from Letterboxd, IMDb, Goodreads or StoryGraph. Choose the file the site gave you, unchanged.'
    : code === 'empty_file'
      ? 'That file is empty.'
      : 'Couldn’t read that file.'
}

/** "Watched twice: Feb 2024, Nov 2024 · ★★★★ → Liked it" */
function lineFor(e: FileEntry, opts: ImportOptions, books: boolean): string {
  const done = books ? 'Read' : 'Watched'
  const w = e.watches
  const when =
    e.status === 'wanted'
      ? books
        ? 'Want to read'
        : 'Watchlist'
      : e.status === 'dropped'
        ? 'Didn’t finish'
        : e.status === 'in_progress'
          ? `${books ? 'Reading' : 'Watching'}${e.startedAt ? `, started ${fmtDay(e.startedAt)}` : ''}`
          : w.length > 1
            ? `${done} ${w.length === 2 ? 'twice' : `${w.length} times`}: ${w.map((x) => fmtMonth(x.at)).join(', ')}`
            : w.length
              ? `${done} ${fmtDay(w[0].at)}`
              : done
  const band = e.loved || e.rating ? (e.loved ? '♥' : '') + (e.rating ? `${e.loved ? ' ' : ''}${stars(e.rating)}` : '') : ''
  const r = bandRating(e, opts)
  return [when, band && `${band}${r !== 'none' ? ` → ${RATING_LABEL[r]}` : ''}`].filter(Boolean).join(', ')
}

function bandRating(e: FileEntry, opts: ImportOptions): Rating {
  if (e.loved || (e.rating ?? 0) >= 5) return opts.map.top
  if (!e.rating) return 'none'
  return opts.map[e.rating >= 3.5 ? 'good' : e.rating >= 2.5 ? 'mid' : 'low']
}

const candLabel = (c: MatchCandidate) => `${c.title}${c.year ? ` (${c.year})` : ''}${c.author ? `, ${c.author}` : ''}`

function Cover({ src, books }: { src?: string | null; books: boolean }) {
  return src ? (
    <img src={src} alt="" loading="lazy" className="aspect-[2/3] w-10 flex-none rounded-md bg-raised object-cover" />
  ) : (
    <div className="grid aspect-[2/3] w-10 flex-none place-items-center rounded-md border border-dashed border-line text-faint">
      {books ? <BookOpen className="size-4" /> : <Clapperboard className="size-4" />}
    </div>
  )
}

/** Not found: look it up by hand. */
function FindIt({ entry, books, onPick }: { entry: FileEntry; books: boolean; onPick: (c: MatchCandidate) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState(entry.title)
  const [busy, setBusy] = useState(false)
  const [hits, setHits] = useState<SearchResult[] | null>(null)
  const go = async () => {
    if (!q.trim()) return
    setBusy(true)
    try {
      setHits(
        books ? await searchBooks(q, 6) : await searchTmdb(q, entry.kind === 'tv' ? 'tv' : entry.kind === 'movie' ? 'movie' : undefined, 6),
      )
    } catch {
      setHits([])
    } finally {
      setBusy(false)
    }
  }
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hit mt-1 inline-flex items-center gap-1 text-xs text-accent-ink hover:underline"
      >
        <Search className="size-3" /> Search for it
      </button>
    )
  return (
    <div className="mt-2 space-y-2">
      <form
        onSubmit={(ev) => {
          ev.preventDefault()
          void go()
        }}
        className="flex max-w-sm gap-2"
      >
        <input
          autoFocus
          value={q}
          onChange={(ev) => setQ(ev.target.value)}
          aria-label={`Search for ${entry.title}`}
          autoComplete="off"
          className="h-8 min-w-0 flex-1 rounded-md border border-line bg-bg px-2.5 text-sm text-fg outline-none focus:border-accent"
        />
        <button
          type="submit"
          className="flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-xs text-fg hover:border-accent"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />} Search
        </button>
      </form>
      {hits && !hits.length && <p className="text-xs text-muted">Nothing found. Try fewer words.</p>}
      {!!hits?.length && (
        <div className="flex flex-wrap gap-2">
          {hits.map((h) => (
            <button
              key={`${h.mediaType}:${h.tmdbId ?? h.hardcoverId}`}
              type="button"
              onClick={() =>
                onPick({
                  sourceId: String(h.tmdbId ?? h.hardcoverId),
                  mediaType: h.mediaType,
                  title: h.title,
                  year: h.year,
                  posterUrl: h.posterUrl,
                  author: h.author ?? null,
                })
              }
              className="rounded-md border border-line px-2 py-0.5 text-left text-xs text-muted hover:border-accent hover:text-fg"
            >
              {h.title}
              {h.year ? ` (${h.year})` : ''}
              {h.author ? `, ${h.author}` : !books ? `, ${h.mediaType === 'tv' ? 'show' : 'film'}` : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

interface View {
  entry: FileEntry
  result?: MatchResult
  pick?: MatchCandidate
  existing?: UserItem
  state: State
  on: boolean
}

/** /import-file/:service: choose an export file, check what was found, then import it. */
export function ImportFile() {
  const { service: raw } = useParams()
  const [service, setService] = useState<FileService>(isFileService(raw) ? raw : 'letterboxd')
  useEffect(() => {
    if (isFileService(raw)) setService(raw)
  }, [raw])
  const meta = SERVICES[service]
  usePageTitle(`Import from ${meta.name}`)
  const { user, loading } = useAuth()
  const { allItems } = useItems()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const fromGuide = useFromGuide()
  const countForGuide = useCountForGuide()

  const [fileError, setFileError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [entries, setEntries] = useState<FileEntry[] | null>(null)
  const [results, setResults] = useState<Map<string, MatchResult>>(new Map())
  const [matched, setMatched] = useState(0)
  const [matchError, setMatchError] = useState(false)
  const [picks, setPicks] = useState<Record<string, MatchCandidate>>({})
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const [filter, setFilter] = useState<'all' | State>('all')
  const [shown, setShown] = useState(PAGE)
  const [opts, setOpts] = useState<ImportOptions>({ dates: true, wanted: true, notes: false, map: DEFAULT_MAP })
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<FileImportResult | null>(null)
  const [showMap, setShowMap] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const [run, setRun] = useState(0)
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)
  const importing = useRef(false)
  const books = meta.books

  // The import bar is fixed to the bottom: keep a row that gets keyboard focus from scrolling under it.
  useEffect(() => {
    const html = document.documentElement
    html.style.scrollPaddingBottom = '7rem'
    return () => void (html.style.scrollPaddingBottom = '')
  }, [])

  // Leaving mid-import would stop it partway: ask first.
  useEffect(() => {
    if (!progress) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [progress])

  // Match as soon as a file is read; results fill in batch by batch.
  useEffect(() => {
    if (!entries?.length) return
    const ctl = new AbortController()
    setMatchError(false)
    matchEntries(
      entries,
      (found, done) => {
        setResults((prev) => new Map([...prev, ...found]))
        setMatched(done)
      },
      ctl.signal,
    ).catch(() => !ctl.signal.aborted && setMatchError(true))
    return () => ctl.abort()
  }, [entries, run])

  const choose = async (file: File | undefined) => {
    if (!file) return
    setFileError(null)
    setReading(true)
    try {
      const read = await readExport(file)
      if (!read.entries.length) throw new Error('empty_file')
      setService(read.service)
      if (read.service !== raw) navigate(`/import-file/${read.service}${fromGuide ? '?from=welcome' : ''}`, { replace: true })
      setResults(new Map())
      setMatched(0)
      setPicks({})
      setToggled({})
      setResult(null)
      setFilter('all')
      setShown(PAGE)
      setEntries(read.entries)
    } catch (err) {
      setFileError(readError(err))
    } finally {
      setReading(false)
      if (input.current) input.current.value = ''
    }
  }

  const bySource = useMemo(() => new Map(allItems.map((i) => [i.title.sourceKey, i])), [allItems])
  const views: View[] = useMemo(
    () =>
      (entries ?? [])
        .filter((e) => opts.wanted || e.status !== 'wanted')
        .map((entry) => {
          const res = results.get(entry.key)
          const pick = picks[entry.key] ?? (res?.sure ? res.candidates[0] : undefined)
          const existing = pick ? bySource.get(candidateKey(pick)) : undefined
          const state: State = !res && !pick ? 'pending' : existing ? 'have' : pick ? 'match' : res?.candidates.length ? 'check' : 'missing'
          const ready = state === 'match' || state === 'have'
          return { entry, result: res, pick, existing, state, on: ready && (toggled[entry.key] ?? true) }
        }),
    [entries, results, picks, toggled, bySource, opts.wanted],
  )
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: views.length }
    for (const v of views) c[v.state] = (c[v.state] ?? 0) + 1
    return c
  }, [views])
  // What each title already in the library would gain ("adds 2 watched dates and a rating"), worked out once.
  const summaries = useMemo(() => {
    const out = new Map<string, string | null>()
    for (const v of views)
      if (v.existing)
        out.set(v.entry.key, updateSummary({ entry: v.entry, pick: v.pick!, existing: v.existing }, opts, books ? 'read' : 'watched'))
    return out
  }, [views, opts, books])
  const plans: Plan[] = useMemo(
    () =>
      views
        .filter((v) => v.on && v.pick && (!v.existing || !!summaries.get(v.entry.key)))
        .map((v) => ({ entry: v.entry, pick: v.pick!, existing: v.existing })),
    [views, summaries],
  )
  const toAdd = plans.filter((p) => !p.existing).length
  const toUpdate = plans.length - toAdd
  const q = query.trim().toLowerCase()
  const visible = views.filter(
    (v) =>
      (filter === 'all' || v.state === filter) &&
      (!q || v.entry.title.toLowerCase().includes(q) || (v.entry.author ?? '').toLowerCase().includes(q)),
  )
  const pending = entries ? views.filter((v) => v.state === 'pending').length : 0
  const toCheck = views.filter((v) => v.state === 'check')
  /** Ticks or unticks every ready row in the current filter. */
  const setAll = (on: boolean) =>
    setToggled((t) => ({
      ...t,
      ...Object.fromEntries(visible.filter((v) => v.state === 'match' || v.state === 'have').map((v) => [v.entry.key, on])),
    }))
  // The list's header checkbox: every ready row in the current filter, some, or none.
  const ready = visible.filter((v) => v.state === 'match' || v.state === 'have')
  const tickedCount = ready.filter((v) => v.on).length
  const allBox = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = tickedCount > 0 && tickedCount < ready.length
  })
  /** "Check these" in one go: the first candidate (the closest title) for each. */
  const useFirstMatches = () => {
    setPicks((p) => ({ ...p, ...Object.fromEntries(toCheck.map((v) => [v.entry.key, v.result!.candidates[0]])) }))
    setToggled((t) => ({ ...t, ...Object.fromEntries(toCheck.map((v) => [v.entry.key, true])) }))
  }

  const doImport = async () => {
    if (!user || !plans.length || importing.current) return
    importing.current = true
    setResult(null)
    const r = await runImport(user.id, plans, opts, (done, total) => setProgress({ done, total })).finally(() => {
      importing.current = false
    })
    setProgress(null)
    setResult(r)
    countForGuide(service, r.added)
    // What went in is now in the library: untick it so a second press doesn't repeat it.
    const failed = new Set(r.failed.map((f) => f.key))
    setToggled((t) => ({ ...t, ...Object.fromEntries(plans.filter((p) => !failed.has(p.entry.key)).map((p) => [p.entry.key, false])) }))
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: libraryKey(user.id) }),
      queryClient.invalidateQueries({ queryKey: historyKey(user.id) }),
    ])
  }

  const filePicker = (
    <input
      ref={input}
      type="file"
      accept={`${meta.accept},.zip,.csv`}
      className="sr-only"
      tabIndex={-1}
      onChange={(ev) => void choose(ev.target.files?.[0])}
    />
  )

  /** Takes the whole import back (Undo this import, in the bar once it's done). */
  const doUndo = async () => {
    if (!user || !result || undoing) return
    setUndoing(true)
    try {
      await undoImport(result.undo)
      countForGuide(service, -result.added)
      setResult(null)
      setToggled({})
      toast({ message: `Took the import back: ${result.added + result.updated} titles as they were.` })
    } catch (err) {
      toast({ message: plainError(err, 'Couldn’t take all of it back. Try again.') })
    } finally {
      setUndoing(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: libraryKey(user.id) }),
        queryClient.invalidateQueries({ queryKey: historyKey(user.id) }),
      ])
    }
  }

  if (!entries) {
    return (
      <div className="max-w-2xl">
        <PageHeader title={`Import from ${meta.name}`}>{fromGuide && <BackToGuide />}</PageHeader>
        <section
          className={clsx(card, 'space-y-4 p-5 transition-colors', dragging && 'border-accent bg-accent/5')}
          onDragOver={(ev) => {
            ev.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(ev) => !ev.currentTarget.contains(ev.relatedTarget as Node | null) && setDragging(false)}
          onDrop={(ev) => {
            ev.preventDefault()
            setDragging(false)
            void choose(ev.dataTransfer.files[0])
          }}
        >
          <div className="space-y-1">
            <p className="text-sm text-fg">{meta.what}.</p>
            <p className="text-sm text-muted">{meta.how}</p>
          </div>
          {!loading && !user ? (
            <Link
              to="/login"
              className="inline-flex h-10 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:brightness-95"
            >
              Sign in to import
            </Link>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => input.current?.click()}
                disabled={reading}
                className="flex h-10 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:brightness-95 disabled:opacity-60"
              >
                {reading ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />}
                Choose file
              </button>
              <span className="text-xs text-faint">{dragging ? 'Drop it to read it' : 'or drop it here'}</span>
            </div>
          )}
          {fileError && (
            <p role="alert" className="text-sm text-bad">
              {fileError}
            </p>
          )}
          <p className="text-xs text-muted">
            The file is read on this device. Only titles, years and IMDb or ISBN numbers are sent, to find each one on{' '}
            {books ? 'Hardcover' : 'TMDB'}. You check everything before it’s added.
          </p>
          {filePicker}
        </section>
      </div>
    )
  }

  const bandName = (b: Band) =>
    service === 'imdb' ? IMDB_BAND_LABEL[b] : service === 'letterboxd' || b !== 'top' ? BAND_LABEL[b] : '★★★★★'
  const mapSummary = (Object.keys(BAND_LABEL) as Band[])
    .map((b) => `${bandName(b)} → ${RATING_LABEL[opts.map[b]].toLowerCase()}`)
    .join(', ')
    .replace(/^/, service === 'imdb' ? 'Ratings: ' : 'Stars: ')
  const toggle = (v: View) => setToggled((t) => ({ ...t, [v.entry.key]: !v.on }))
  const pickFor = (v: View, c: MatchCandidate) => {
    setPicks((p) => ({ ...p, [v.entry.key]: c }))
    setToggled((t) => ({ ...t, [v.entry.key]: true }))
  }

  return (
    <div className="max-w-3xl space-y-4 pb-28">
      <PageHeader title={`Import from ${meta.name}`} meta={`${entries.length} in your file`}>
        {fromGuide && <BackToGuide />}
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-xs text-fg hover:border-accent"
        >
          <FileUp className="size-3.5" /> Another file
        </button>
        {filePicker}
      </PageHeader>
      {fileError && (
        <p role="alert" className="text-sm text-bad">
          {fileError}
        </p>
      )}

      <div className={clsx(card, 'flex flex-wrap items-start justify-between gap-x-4 gap-y-2 p-4 text-sm')}>
        <p className="min-w-0 flex-1 text-muted">
          {mapSummary}. Brings{' '}
          {[opts.dates && (books ? 'read dates' : 'watched dates'), opts.wanted && 'your watchlist', opts.notes && 'reviews']
            .filter(Boolean)
            .join(', ')
            .replace(/, (?=[^,]*$)/, ' and ') || 'titles only'}
          . Titles already in your library gain dates and ratings; nothing is overwritten.
        </p>
        <button
          type="button"
          aria-expanded={showMap}
          aria-controls="import-options"
          onClick={() => setShowMap((v) => !v)}
          className="hit text-sm text-accent-ink hover:underline"
        >
          {showMap ? 'Done' : 'Change'}
        </button>
      </div>
      {showMap && (
        <div id="import-options" className={clsx(card, 'grid gap-5 p-4 sm:grid-cols-2')}>
          <div className="space-y-1.5">
            <p className={labelClass}>{service === 'imdb' ? 'Your IMDb ratings become' : 'Star ratings become'}</p>
            {(Object.keys(BAND_LABEL) as Band[]).map((b) => (
              <label key={b} className="flex items-center justify-between gap-3 text-sm">
                <span className="font-mono text-muted">{bandName(b)}</span>
                <select
                  value={opts.map[b]}
                  onChange={(ev) => setOpts((o) => ({ ...o, map: { ...o.map, [b]: ev.target.value as Rating } }))}
                  className="h-8 w-40 rounded-md border border-line bg-bg px-2 text-sm text-fg outline-none focus:border-accent"
                >
                  {(Object.keys(RATING_LABEL) as Rating[]).map((r) => (
                    <option key={r} value={r}>
                      {RATING_LABEL[r]}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="space-y-2 text-sm">
            <p className={labelClass}>What comes over</p>
            {(
              [
                ['dates', `${books ? 'Read' : 'Watched'} dates and ${books ? 'rereads' : 'rewatches'}, into History`],
                ['wanted', meta.watchlist],
                ['notes', 'Reviews, into Notes'],
              ] as const
            ).map(([k, l]) => (
              <label key={k} className="flex cursor-pointer items-center gap-2 text-fg">
                <input
                  type="checkbox"
                  checked={opts[k]}
                  onChange={(ev) => setOpts((o) => ({ ...o, [k]: ev.target.checked }))}
                  className="size-4 accent-[var(--color-accent)]"
                />
                {l}
              </label>
            ))}
          </div>
        </div>
      )}

      {pending > 0 && (
        <div className="flex items-center gap-3 text-sm text-muted" role="status">
          <Loader2 className="size-4 flex-none animate-spin" />
          <span>
            Finding them on {books ? 'Hardcover' : 'TMDB'}… {matched} of {entries.length}
            {books && ' (books go slowly, about 30 a minute)'}
          </span>
        </div>
      )}
      {matchError && (
        <p role="alert" className="text-sm text-bad">
          Finding titles stopped partway.{' '}
          <button type="button" className="text-accent-ink hover:underline" onClick={() => setRun((n) => n + 1)}>
            Carry on
          </button>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => (setFilter(f.id), setShown(PAGE))}
            className={clsx(
              'flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs',
              filter === f.id ? 'border-fg bg-raised text-fg' : 'border-line text-muted hover:text-fg',
            )}
          >
            {f.label} <span className="font-mono text-faint">{counts[f.id] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line px-3 text-sm text-muted focus-within:border-accent sm:max-w-xs">
          <Search className="size-3.5 shrink-0" aria-hidden="true" />
          <input
            name="filter"
            autoComplete="off"
            value={query}
            onChange={(ev) => (setQuery(ev.target.value), setShown(PAGE))}
            placeholder={books ? 'Filter by title or author…' : 'Filter by title…'}
            aria-label="Filter the list"
            className="w-full bg-transparent text-fg outline-none placeholder:text-faint"
          />
        </label>
        {toCheck.length > 0 && (
          <button type="button" onClick={useFirstMatches} className={toolButton}>
            Use the closest match for {toCheck.length} to check
          </button>
        )}
      </div>

      {!!result?.failed.length && !progress && (
        <div role="status" className={clsx(card, 'space-y-1 border-bad/50 p-3 text-sm')}>
          <p className="text-fg">{result.failed.length} couldn’t be imported. They’re still ticked: press Import again to retry.</p>
          <ul className="list-inside list-disc text-xs text-muted">
            {result.failed.slice(0, 20).map((f) => (
              <li key={f.key}>{f.title}</li>
            ))}
            {result.failed.length > 20 && <li>and {result.failed.length - 20} more</li>}
          </ul>
        </div>
      )}

      {visible.length ? (
        <ul className={clsx(card, 'divide-y divide-line')}>
          {ready.length > 0 && (
            <li className="px-3 py-2">
              <label className="flex w-fit cursor-pointer items-center gap-3 text-sm text-muted">
                <input
                  ref={allBox}
                  type="checkbox"
                  checked={tickedCount === ready.length}
                  onChange={() => setAll(tickedCount < ready.length)}
                  aria-label={tickedCount < ready.length ? 'Tick every ready title' : 'Untick every title'}
                  className="hit size-4 accent-[var(--color-accent)]"
                />
                <span aria-hidden="true">
                  <span className="font-mono text-fg">{tickedCount}</span> of {ready.length} ticked
                </span>
              </label>
            </li>
          )}
          {visible.slice(0, shown).map((v) => {
            const summary = summaries.get(v.entry.key) ?? null
            const selectable = v.state === 'match' || (v.state === 'have' && !!summary)
            return (
              <li key={v.entry.key} className="flex gap-3 p-3">
                <Cover src={v.pick?.posterUrl} books={books} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-fg">
                    {v.entry.title} <span className="font-mono text-xs font-normal text-muted">{v.entry.year ?? v.entry.author ?? ''}</span>
                  </p>
                  <p className="text-xs text-muted">{lineFor(v.entry, opts, books)}</p>
                  {v.pick && picks[v.entry.key] && (
                    <p className="mt-1 text-xs text-muted">
                      As {candLabel(v.pick)}{' '}
                      <button
                        type="button"
                        className="text-accent-ink hover:underline"
                        onClick={() =>
                          setPicks((prev) => {
                            const next = { ...prev }
                            delete next[v.entry.key]
                            return next
                          })
                        }
                      >
                        Change
                      </button>
                    </p>
                  )}
                  {v.state === 'check' && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-warn">Which one?</span>
                      {v.result!.candidates.map((c) => (
                        <button
                          key={candidateKey(c)}
                          type="button"
                          onClick={() => pickFor(v, c)}
                          className="rounded-md border border-line px-2 py-0.5 text-xs text-muted hover:border-accent hover:text-fg"
                        >
                          {candLabel(c)}
                          {!books && `, ${c.mediaType === 'tv' ? 'show' : 'film'}`}
                        </button>
                      ))}
                    </div>
                  )}
                  {(v.state === 'missing' || v.state === 'check') && (
                    <div className={clsx(v.state === 'missing' && 'flex flex-wrap items-baseline gap-x-2')}>
                      {v.state === 'missing' && <p className="mt-1 text-xs text-bad">Not found on {books ? 'Hardcover' : 'TMDB'}.</p>}
                      <FindIt entry={v.entry} books={books} onPick={(c) => pickFor(v, c)} />
                    </div>
                  )}
                  {v.state === 'have' && (
                    <p className={clsx('mt-1 text-xs', summary ? 'text-good' : 'text-muted')}>
                      In your library{summary ? `: ${summary}` : ', nothing new to add'}
                    </p>
                  )}
                  {v.state === 'pending' && <p className="mt-1 text-xs text-faint">Finding…</p>}
                </div>
                {selectable && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={v.on}
                    aria-label={`Import ${v.entry.title}`}
                    onClick={() => toggle(v)}
                    className={clsx(
                      'hit mt-1 grid size-6 flex-none place-items-center rounded-full border-2',
                      v.on ? 'border-accent bg-accent text-accent-fg' : 'border-line text-transparent hover:border-muted',
                    )}
                  >
                    <Check className="size-3.5" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="py-8 text-center text-sm text-muted">Nothing here.</p>
      )}
      {visible.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mx-auto flex h-9 items-center rounded-md border border-line px-4 text-sm text-fg hover:border-accent"
        >
          Show more ({visible.length - shown} left)
        </button>
      )}

      <div className="fixed inset-x-0 bottom-16 z-20 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur md:bottom-0 md:left-56 md:px-6">
        <div aria-live="polite" className="flex max-w-3xl flex-wrap items-center gap-3">
          {progress ? (
            <>
              <Loader2 className="size-4 animate-spin text-muted" />
              <span className="text-sm text-fg">
                Importing… {progress.done} / {progress.total}
              </span>
              <div className="h-1.5 min-w-[8rem] flex-1 overflow-hidden rounded-full bg-faint/40">
                <div
                  className="bar-fill h-full bg-accent-ink"
                  style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 100}%` }}
                />
              </div>
            </>
          ) : result && !plans.length ? (
            <p className="flex-1 text-sm text-fg">
              Added <b>{result.added}</b>
              {result.updated ? (
                <>
                  , updated <b>{result.updated}</b>
                </>
              ) : null}
              .
              {result.failed.length ? <span className="text-bad"> {result.failed.length} couldn’t be imported (listed above).</span> : null}{' '}
              {fromGuide ? (
                <Link to={GUIDE} className="text-accent-ink hover:underline">
                  Back to setup
                </Link>
              ) : (
                <Link to="/logbook" className="text-accent-ink hover:underline">
                  Open Logbook
                </Link>
              )}
              {result.added + result.updated > 0 && (
                <>
                  {' '}
                  or{' '}
                  <button
                    type="button"
                    onClick={() => void doUndo()}
                    disabled={undoing}
                    className="text-accent-ink hover:underline disabled:opacity-60"
                  >
                    {undoing ? 'Taking it back…' : 'undo this import'}
                  </button>
                </>
              )}
            </p>
          ) : (
            <p className="flex-1 text-sm text-muted">
              <span className="font-mono text-fg">{toAdd}</span> to add, <span className="font-mono text-fg">{toUpdate}</span> to update
              {pending > 0 && ', more as they’re found'}
            </p>
          )}
          {!progress && (
            <button
              type="button"
              onClick={() => void doImport()}
              disabled={!plans.length}
              className="ml-auto flex h-10 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:brightness-95 disabled:opacity-50"
            >
              {!plans.length
                ? 'Import'
                : [toAdd && `Add ${toAdd}`, toUpdate && `${toAdd ? 'update' : 'Update'} ${toUpdate}`].filter(Boolean).join(' and ')}
            </button>
          )}
          {result && !progress && (
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setResult(null)}
              className="hit grid size-8 place-items-center rounded-md text-muted hover:text-fg"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
