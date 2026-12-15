import clsx from 'clsx'
import { usePageTitle } from '../lib/usePageTitle'
import { useCallback, useMemo, useRef, useState, ViewTransition, type RefObject } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CheckSquare, Eye, EyeOff, Layers, LayoutGrid, Loader2, Rows3, Share2, Sparkles, X } from 'lucide-react'
import { OverflowMenu, type MenuItem } from '../components/OverflowMenu'
import { BulkBar, SelectableCard } from '../components/BulkBar'
import { PageHeader } from '../components/PageHeader'
import { PageSkeleton } from '../components/LazyPage'
import { PosterCard } from '../components/PosterCard'
import { ProgressRows } from '../components/ProgressRows'
import { SectionBlock } from '../components/SectionBlock'
import { LetterRail, letterAnchor } from '../components/LetterRail'
import {
  LABELS,
  typesLabel,
  activeCount,
  applyFilters,
  clearFilters,
  groupItems,
  sortItems,
  sortLabel,
  anyReversed,
  withTypes,
  type Filters,
  DEFAULT_SORT,
} from '../lib/filters'
import { filterByTitle } from '../lib/fuzzy'
import { useLibrarySearch } from '../lib/librarySearch'
import { fullSearchHref } from '../components/SearchBox'
import { AddFromSearch, sourceName, useAddCandidates, type AddCandidates } from '../components/AddFromSearch'
import type { MediaType, UserItem } from '../types'
import { useItems } from '../lib/library'
import { useFoldedSections, useLibraryView } from '../lib/libraryView'
import { sectionsFor, type Section } from '../lib/sections'
import { copyText, shareUrl, useShareActions } from '../lib/shares'
import { shareableView } from '../lib/sharedView'
import { data as backend } from '../lib/data'
import { toast } from '../lib/toast'
import { releaseInfo } from '../lib/release'
import { statusLabelFor } from '../lib/statusLabels'
import { rulesFrom, useFilters } from '../lib/useFilters'
import { useCollectionActions, useCollections } from '../lib/collections'

const grid = 'grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:gap-x-4 sm:gap-y-6'

/**
 * One removable pill per active filter value, plus Clear all. `covered`: settings a Show/Hide toggle below already
 * shows (archived, Released-only on Games), left out so they aren't shown twice.
 */
function ActiveFilters({
  f,
  set,
  covered = {},
}: {
  f: Filters
  set: (next: Filters) => void
  covered?: { archived?: boolean; released?: boolean }
}) {
  const pills: { key: string; label: string; remove: () => void }[] = []
  const without = <T,>(list: T[], v: T) => list.filter((x) => x !== v)
  // "Is not" groups read as "Not: …".
  const not = (key: 'status' | 'rating' | 'genre' | 'coop', label: string) => (f.neg[key] ? `Not: ${label}` : label)
  f.status.forEach((v) =>
    pills.push({
      key: `s-${v}`,
      label: not('status', statusLabelFor(v, f.types)),
      remove: () => set({ ...f, status: without(f.status, v) }),
    }),
  )
  f.priority.forEach((v) =>
    pills.push({ key: `p-${v}`, label: `Priority: ${LABELS.priority[v]}`, remove: () => set({ ...f, priority: without(f.priority, v) }) }),
  )
  f.rating.forEach((v) =>
    pills.push({ key: `r-${v}`, label: not('rating', LABELS.rating[v]), remove: () => set({ ...f, rating: without(f.rating, v) }) }),
  )
  f.availability.forEach((v) =>
    pills.push({
      key: `av-${v}`,
      label: v === 'available' ? 'Available to me' : LABELS.availability[v],
      remove: () => set({ ...f, availability: without(f.availability, v) }),
    }),
  )
  f.release.forEach(
    (v) =>
      !(covered.released && v === 'released') &&
      pills.push({ key: `rel-${v}`, label: LABELS.release[v], remove: () => set({ ...f, release: without(f.release, v) }) }),
  )
  f.genre.forEach((v) => pills.push({ key: `g-${v}`, label: not('genre', v), remove: () => set({ ...f, genre: without(f.genre, v) }) }))
  f.tvStatus.forEach((v) =>
    pills.push({ key: `ts-${v}`, label: LABELS.tvStatus[v], remove: () => set({ ...f, tvStatus: without(f.tvStatus, v) }) }),
  )
  f.coop.forEach((v) =>
    pills.push({ key: `co-${v}`, label: not('coop', LABELS.coop[v]), remove: () => set({ ...f, coop: without(f.coop, v) }) }),
  )
  f.deck.forEach((v) => pills.push({ key: `dk-${v}`, label: LABELS.deck[v], remove: () => set({ ...f, deck: without(f.deck, v) }) }))
  f.access.forEach((v) =>
    pills.push({ key: `ac-${v}`, label: LABELS.access[v], remove: () => set({ ...f, access: without(f.access, v) }) }),
  )
  f.length.forEach((v) =>
    pills.push({ key: `ln-${v}`, label: LABELS.length[v], remove: () => set({ ...f, length: without(f.length, v) }) }),
  )
  f.deal.forEach((v) => pills.push({ key: `dl-${v}`, label: LABELS.deal[v], remove: () => set({ ...f, deal: without(f.deal, v) }) }))
  if (f.maxPrice != null) pills.push({ key: 'maxprice', label: `Under ${f.maxPrice}`, remove: () => set({ ...f, maxPrice: null }) })
  // Filters that left the panel, still honoured when an older link or saved collection uses them: shown here so
  // they're visible and can be removed.
  if (f.minScore != null) pills.push({ key: 'score', label: `Score ${f.minScore}+`, remove: () => set({ ...f, minScore: null }) })
  if (f.yearFrom != null || f.yearTo != null)
    pills.push({
      key: 'year',
      label: `Year ${f.yearFrom ?? '…'}–${f.yearTo ?? '…'}`,
      remove: () => set({ ...f, yearFrom: null, yearTo: null }),
    })
  if (f.added) pills.push({ key: 'added', label: `Added: ${LABELS.added[f.added]}`, remove: () => set({ ...f, added: null }) })
  f.tvProgress.forEach((v) =>
    pills.push({ key: `tp-${v}`, label: LABELS.tvProgress[v], remove: () => set({ ...f, tvProgress: without(f.tvProgress, v) }) }),
  )
  // The Archive page is archived=only; that's the page itself, not a filter to remove.
  if (f.archived === 'include' && !covered.archived)
    pills.push({ key: 'archived', label: 'Including archived', remove: () => set({ ...f, archived: 'hide' }) })
  if (pills.length === 0) return null

  return (
    <div className="mb-5 flex flex-wrap items-center gap-1.5">
      {pills.map((p) => (
        <button
          key={p.key}
          type="button"
          onClick={p.remove}
          aria-label={`Remove filter ${p.label}`}
          className="hit flex h-7 items-center gap-1.5 rounded-md bg-raised pr-2 pl-2.5 text-xs text-fg hover:bg-line"
        >
          {p.label}
          <X className="size-3 text-muted" />
        </button>
      ))}
      <button type="button" onClick={() => set(clearFilters(f))} className="hit ml-1 text-xs text-muted hover:text-fg">
        Clear all
      </button>
    </div>
  )
}

/** One page for everything on deck — type, filters, sort and group all come from the URL. */
/**
 * Changing sort or filters glides posters to their new places. Each animated card is captured separately,
 * so very long lists skip it and simply re-lay out.
 */
const REORDER_MAX = 60
// Not while searching: typing changes the list on every key, so it re-lays out at once (as Steam's library search does).
function Reorderable({ id, on, quiet, children }: { id: string; on: boolean; quiet: boolean; children: React.ReactNode }) {
  return on ? (
    // Named by title, so a card glides from one section to another instead of fading out and in.
    <ViewTransition
      name={`lib-${id}`}
      default="none"
      update={quiet ? 'none' : 'reorder'}
      enter={quiet ? 'none' : 'card-in'}
      exit={quiet ? 'none' : 'card-out'}
    >
      {children}
    </ViewTransition>
  ) : (
    children
  )
}

export function Library() {
  const { items, allItems, isLoading, isSample } = useItems()
  const [f, set] = useFilters()
  // The date bands (This week, Last month…) are cut from today's date, so a tab left open overnight redoes them.
  const today = new Date().toDateString()
  const pageTitle =
    f.archived === 'only' ? (f.types.length ? `Archived ${typesLabel(f.types, true)}` : 'Archive') : (typesLabel(f.types) ?? 'Library')
  usePageTitle(pageTitle)
  const [view, setView] = useLibraryView(f.type)
  const rows = view === 'rows'
  const [folded, toggleFold] = useFoldedSections()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { data: collections = [] } = useCollections()
  const { create, setRules } = useCollectionActions()
  const [saving, setSaving] = useState(false)
  const [saveName, setSaveName] = useState('')
  // Select mode: tap cards to pick several, then act on them from the bar at the bottom.
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  // Share: a read-only link that carries this view's filters, group and sort (opened later, it applies them live).
  const { getOrCreate } = useShareActions()
  const shareThisView = async () => {
    const v = shareableView(f)
    try {
      const link = await getOrCreate.mutateAsync({ mediaType: v.mediaType, view: v.view || null })
      const url = shareUrl(link.token)
      const copied = await copyText(url)
      toast({
        message:
          `${copied ? 'Link copied.' : `Copy this link: ${url}`} Viewers see this view, read-only.` +
          (v.leftOut.length ? ` Not included: ${v.leftOut.join(', ')}.` : ''),
        duration: 8000,
      })
    } catch {
      toast({ message: 'Couldn’t make the link. Please try again.', tone: 'error' })
    }
  }
  const stopSelecting = useCallback(() => {
    setSelecting(false)
    setPicked(new Set())
  }, [])
  const togglePick = (id: string) =>
    setPicked((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const smartId = params.get('smart')
  const editing = smartId ? collections.find((c) => c.id === smartId && c.rules != null) : undefined

  // What's typed in the top bar's search box: the posters narrow to matching titles as you type.
  // (Live from the box; the address's ?q= follows a moment later.)
  const q = useLibrarySearch().trim()

  // Filtering, sorting and grouping a large library is the expensive part of this page:
  // only redo it when the library, the filters or the search change.
  const { inType, results, archivedCount, preReleaseCount, sections, hiddenMatches } = useMemo(() => {
    void today
    const inType = f.types.length ? items.filter((i) => f.types.includes(i.title.mediaType)) : items
    // allItems, so the Archived filter can bring archived titles back (applyFilters hides them by default).
    const results = sortItems(filterByTitle(applyFilters(allItems, f), q, searchTexts), f.sort, f.sortRev)
    // Matches the type or filters leave out (Light No Fire while you're on TV shows), to offer them.
    const hiddenMatches = q ? filterByTitle(allItems, q, searchTexts).filter((i) => !results.includes(i)) : []
    const archivedCount = allItems.filter((i) => i.archivedAt && (!f.types.length || f.types.includes(i.title.mediaType))).length
    // Games: how many aren't out yet, for the Hide/Show pre-release toggle.
    const preReleaseCount = f.type === 'game' ? inType.filter((i) => releaseInfo(i.title).preRelease).length : 0
    // Group by decides the sections when one is picked; otherwise the sort cuts them (A, B, C… · 90–100%, 80–89%…).
    const sections: Section[] =
      f.group === 'none'
        ? sectionsFor(results, f.sort, f.type)
        : groupItems(results, f.group, f.type, f.groupRev).map(({ key, label, items }) => ({ key, label, items }))
    return {
      inType,
      results,
      archivedCount,
      preReleaseCount,
      hiddenMatches,
      sections,
    }
  }, [items, allItems, f, q, today])

  const hidesPreRelease = f.release.length === 1 && f.release[0] === 'released'
  // "20 of 28" while filters narrow the list. Showing archived titles isn't narrowing, so it isn't counted, and the
  // total takes them in (it was "56 of 49").
  const total = inType.length + (f.archived === 'include' ? archivedCount : 0)
  const narrowing = activeCount(f) - (f.archived === 'include' ? 1 : 0)
  const meta = (narrowing > 0 || q) && f.archived !== 'only' ? `${results.length} of ${total}` : `${results.length}`
  /**
   * The matches the page leaves out: to their type when they're all in one (Light No Fire from TV shows to Games),
   * otherwise every type; filters off, and archived ones shown when that's where they are.
   */
  const showAllMatches = () => {
    const types = [...new Set(hiddenMatches.map((i) => i.title.mediaType))]
    set({
      ...withTypes(clearFilters(f), types.length === 1 ? types : []),
      archived: hiddenMatches.some((i) => i.archivedAt) ? 'include' : 'hide',
    })
  }
  const searchEverywhere = fullSearchHref(q, f.type ?? 'all')
  // Titles you don't have yet, from the catalogues, listed under the posters (or in their place when none match).
  const adds = useAddCandidates(q, f.type ?? 'all')
  const addsHeading = useRef<HTMLHeadingElement>(null)

  if (isLoading) return <PageSkeleton />
  // Only what's on screen counts (a filter change can hide something you'd picked).
  const selected = selecting ? results.filter((i) => picked.has(i.id)) : []
  const card = (item: (typeof results)[number]) => (
    <SelectableCard selecting={selecting} selected={picked.has(item.id)} onToggle={() => togglePick(item.id)} label={item.title.title}>
      {/* Big libraries: the browser skips laying out and painting cards that are off screen. */}
      <PosterCard item={item} className={results.length > REORDER_MAX ? 'cv-auto' : undefined} showDeal={f.deal.length > 0} />
    </SelectableCard>
  )

  const shown = typesLabel(f.types)
  const title = pageTitle
  // Alphabetical sections are single letters (mono face); the A–Z rail comes in once the list is long enough to want it.
  const byLetter = f.group === 'none' && f.sort === 'title'
  // By the size of the list you're in, not the matches, so typing in the search box doesn't shift the grid.
  const showRail = byLetter && (q ? inType.length : results.length) >= 40
  // Which section each letter's rail button goes to (a merged "B–H" band answers for all its letters).
  const railLetters = new Map(sections.flatMap((sec) => (sec.covers ?? [sec.key]).map((l) => [l, sec.key] as const)))
  // Folds are remembered per page (All, Games…), since the same band name holds different titles on each.
  const foldPage = f.types.length ? f.types.join('+') : 'all'
  // What the sections mean when it isn't obvious: a group is set (the sort now orders inside each), or scores of
  // different kinds share one scale.
  const sectionNote =
    f.group !== 'none'
      ? f.sort === 'off'
        ? null
        : `${sortLabel(f.sort, f.types)} orders the titles inside each group.`
      : f.sort === 'score' && f.types.length !== 1
        ? 'Scores on one 0–100 scale: IMDb × 10, Steam %, Hardcover × 20'
        : null

  const phoneMenu: MenuItem[] = [
    ...(results.length > 0
      ? [
          {
            key: 'select',
            label: selecting ? 'Done selecting' : 'Select titles',
            icon: <CheckSquare className="size-4 text-muted" />,
            onSelect: () => {
              if (selecting) return stopSelecting()
              if (rows) setView('covers')
              setSelecting(true)
            },
          },
        ]
      : []),
    { key: 'collections', label: 'Collections', icon: <Layers className="size-4 text-muted" />, to: '/collections' },
    ...(archivedCount > 0 && f.archived !== 'only'
      ? [
          {
            key: 'archived',
            label: f.archived === 'hide' ? 'Show archived' : 'Hide archived',
            note: String(archivedCount),
            icon: f.archived === 'hide' ? <EyeOff className="size-4 text-muted" /> : <Eye className="size-4 text-muted" />,
            onSelect: () => set({ ...f, archived: f.archived === 'hide' ? 'include' : 'hide' }),
          },
        ]
      : []),
    ...(!editing && (activeCount(f) > 0 || f.sort !== DEFAULT_SORT || anyReversed(f))
      ? [
          {
            key: 'smart',
            label: 'Save as smart collection',
            icon: <Sparkles className="size-4 text-muted" />,
            onSelect: () => setSaving(true),
          },
        ]
      : []),
  ]

  return (
    <div>
      <PageHeader title={title} meta={meta}>
        {/* Only once something differs from the defaults (choosing a type alone doesn't count). */}
        {!isSample && !editing && (activeCount(f) > 0 || f.sort !== DEFAULT_SORT || anyReversed(f)) && (
          <button
            type="button"
            onClick={() => setSaving((v) => !v)}
            aria-expanded={saving}
            className="hidden h-9 items-center gap-1.5 rounded-md border border-line px-3 text-xs text-fg hover:border-accent md:flex"
          >
            <Sparkles className="size-3.5" /> Save as smart collection
          </button>
        )}
        {/* Shown in both views, so the Covers/Progress switch never moves (or drops to its own line on narrower
            windows) when you flip views. Selecting works on covers, so from Progress it switches to Covers first. */}
        {!isSample && results.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (selecting) return stopSelecting()
              if (rows) setView('covers')
              setSelecting(true)
            }}
            aria-pressed={selecting}
            className={clsx(
              'hit hidden h-9 items-center gap-1.5 rounded-md border px-3 text-xs hover:border-accent md:flex',
              selecting ? 'border-accent bg-accent/10 text-fg' : 'border-line text-fg',
            )}
          >
            <CheckSquare className="size-3.5" /> {selecting ? 'Done' : 'Select'}
          </button>
        )}
        {/* Last, so it keeps its place at the right edge whichever buttons are showing. */}
        <div role="radiogroup" aria-label="Show as" className="flex rounded-md border border-line p-0.5 text-xs">
          {[
            { on: false, label: 'Covers', icon: LayoutGrid },
            { on: true, label: 'List', icon: Rows3 },
          ].map((v) => (
            <button
              key={v.label}
              type="button"
              role="radio"
              aria-checked={rows === v.on}
              onClick={() => {
                if (v.on && selecting) stopSelecting()
                setView(v.on ? 'rows' : 'covers')
              }}
              className={clsx(
                'hit flex h-8 items-center gap-1.5 rounded px-2.5',
                rows === v.on ? 'bg-raised font-medium text-fg' : 'text-muted hover:text-fg',
              )}
            >
              <v.icon className="size-3.5" />
              <span className="sr-only md:not-sr-only">{v.label}</span>
            </button>
          ))}
        </div>
        {!isSample && backend && (
          <button
            type="button"
            onClick={shareThisView}
            disabled={getOrCreate.isPending}
            aria-label="Share this view"
            title="Share this view: a read-only link with these filters, group and sort"
            className="hit grid size-9 shrink-0 place-items-center rounded-md border border-line text-muted hover:border-accent hover:text-fg disabled:opacity-60"
          >
            {getOrCreate.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Share2 className="size-3.5" />}
          </button>
        )}
        {/* Phones only: what has no room in the header (the same actions show as buttons from md up). */}
        {!isSample && phoneMenu.length > 0 && <OverflowMenu label="More actions" items={phoneMenu} className="md:hidden" />}
      </PageHeader>
      {sectionNote && <p className="-mt-2 mb-4 text-sm text-muted">{sectionNote}</p>}
      {editing && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/60 bg-accent/5 px-4 py-3">
          <p className="text-sm text-fg">
            Editing the rules of <b>{editing.name}</b>. Change the type, filters or sort, then save.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                setRules.mutate({ id: editing.id, rules: rulesFrom(f) }, { onSuccess: () => navigate(`/collections/${editing.id}`) })
              }
              disabled={setRules.isPending}
              className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-fg disabled:opacity-60"
            >
              {setRules.isPending && <Loader2 className="size-3.5 animate-spin" />}
              Save changes
            </button>
            <button
              type="button"
              onClick={() => navigate(`/collections/${editing.id}`)}
              className="h-8 rounded-md border border-line px-3 text-xs text-fg hover:border-accent"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {saving && !editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!saveName.trim()) return
            create.mutate({ name: saveName, rules: rulesFrom(f) }, { onSuccess: (id) => navigate(`/collections/${id}`) })
          }}
          className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-4 py-3"
        >
          <p className="w-full text-xs text-muted">
            A smart collection keeps these filters and sort, and updates itself as your library changes.
          </p>
          <input
            name="name"
            autoFocus
            autoComplete="off"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            placeholder="Name, e.g. Quick wins…"
            maxLength={80}
            aria-label="Smart collection name"
            className="h-9 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm text-fg outline-none placeholder:text-faint focus:border-accent"
          />
          <button
            type="submit"
            disabled={!saveName.trim() || create.isPending}
            className="flex h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg disabled:opacity-60"
          >
            {create.isPending && <Loader2 className="size-4 animate-spin" />}
            Save
          </button>
        </form>
      )}
      <ActiveFilters f={f} set={set} covered={{ archived: archivedCount > 0, released: preReleaseCount > 0 && hidesPreRelease }} />
      {/* Quick show/hide switches for the two things people most often want out of the way. */}
      {(archivedCount > 0 || preReleaseCount > 0) && f.archived !== 'only' && (
        <div
          className={clsx(
            '-mt-3 mb-4 flex-wrap gap-2',
            // On phones the archived switch lives in the ⋯ menu; it only shows here while archived titles are on.
            preReleaseCount > 0 || f.archived === 'include' ? 'flex' : 'hidden md:flex',
          )}
        >
          {archivedCount > 0 && (
            <ToggleChip
              className={f.archived === 'include' ? undefined : 'hidden md:flex'}
              on={f.archived === 'hide'}
              onClick={() => set({ ...f, archived: f.archived === 'hide' ? 'include' : 'hide' })}
              hide="Hide archived"
              show={`Show archived (${archivedCount})`}
            />
          )}
          {preReleaseCount > 0 && (
            <ToggleChip
              on={hidesPreRelease}
              onClick={() => set({ ...f, release: hidesPreRelease ? [] : ['released'] })}
              hide={`Hide pre-release (${preReleaseCount})`}
              show="Show pre-release"
            />
          )}
        </div>
      )}

      {q && (
        <SearchLine
          q={q}
          count={results.length}
          hidden={hiddenMatches}
          types={f.types}
          onShowAll={showAllMatches}
          adds={adds}
          addsHeading={addsHeading}
        />
      )}
      {inType.length === 0 && !q ? (
        <p className="py-16 text-center text-sm text-muted">
          {!isSample && (f.type === 'game' || f.type === 'book')
            ? f.type === 'book'
              ? 'No books yet. Use the search bar to add one.'
              : 'No games yet. Use the search bar to add one.'
            : 'Nothing here yet. Use the search bar to add something.'}
        </p>
      ) : results.length === 0 && f.archived === 'only' && narrowing <= 0 ? (
        <p className="py-16 text-center text-sm text-muted">
          Nothing archived{shown ? ` in ${typesLabel(f.types, true)}` : ''}. Archive a title from its page to keep it off Home and the
          Library without losing it.
        </p>
      ) : results.length === 0 && q && adds.enabled ? (
        // Not in the library (or not under these filters): what you could add takes the posters' place.
        <AddFromSearch c={adds} lead headingRef={addsHeading} />
      ) : results.length === 0 && q ? (
        // Signed out (the sample library): the full search page.
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <Link
            to={searchEverywhere}
            className="flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
          >
            Search to add “{q}”
          </Link>
        </div>
      ) : results.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted">
          Nothing matches these filters.{' '}
          <button type="button" onClick={() => set(clearFilters(f))} className="text-accent-ink hover:underline">
            Clear filters
          </button>
        </p>
      ) : (
        <div className={clsx(rows ? 'max-w-5xl space-y-8' : 'space-y-10', showRail && 'pr-7 md:pr-10')}>
          {sections.map((sec) => {
            const foldKey = `${foldPage}:${f.group === 'none' ? `sort:${f.sort}` : f.group}:${sec.key}`
            return (
              <SectionBlock
                key={sec.key}
                label={sec.label}
                hint={sec.hint}
                count={sec.items.length}
                // Searching opens every section, so a match is never hidden under a shut heading.
                folded={folded.has(foldKey) && !q}
                onToggle={() => toggleFold(foldKey)}
                letter={byLetter}
                anchor={byLetter ? letterAnchor(sec.key) : undefined}
              >
                {rows ? (
                  <ProgressRows items={sec.items} sort={f.sort} />
                ) : (
                  <div className={grid}>
                    {sec.items.map((item) => (
                      <Reorderable key={item.id} id={item.id} on={results.length <= REORDER_MAX} quiet={!!q}>
                        {card(item)}
                      </Reorderable>
                    ))}
                  </div>
                )}
              </SectionBlock>
            )
          })}
        </div>
      )}
      {showRail && <LetterRail present={railLetters} />}

      {q && adds.enabled && results.length > 0 && <AddFromSearch c={adds} headingRef={addsHeading} />}

      {selecting && (
        <BulkBar
          selected={selected}
          visible={results.length}
          archivedView={f.archived === 'only'}
          onSelectAll={() => setPicked(new Set(results.map((i) => i.id)))}
          onClear={() => setPicked(new Set())}
          pageType={f.type}
          onDone={stopSelecting}
        />
      )}
      {selecting && <div className="h-24" aria-hidden />}

      {isSample && (
        <p className="mt-10 text-center text-xs text-faint">
          A sample library to try out.{' '}
          <Link to="/login" className="hit text-accent-ink hover:underline">
            Sign in
          </Link>{' '}
          to keep your own.
        </p>
      )}
    </div>
  )
}

/**
 * A show/hide switch: `on` means the things are hidden, so it offers to show them (and the reverse). The label says
 * what tapping it does.
 */
function ToggleChip({
  on,
  onClick,
  hide,
  show,
  className,
}: {
  on: boolean
  onClick: () => void
  hide: string
  show: string
  className?: string
}) {
  const Icon = on ? Eye : EyeOff
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'hit flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-muted hover:border-accent hover:text-fg',
        className,
      )}
    >
      <Icon className="size-3.5" />
      {on ? show : hide}
    </button>
  )
}

/** The search box's words, matched against the title (and a book's authors, so "sanderson" finds his books). */
function searchTexts(i: UserItem): (string | undefined)[] {
  const authors = i.title.mediaType === 'book' && Array.isArray(i.title.details?.authors) ? (i.title.details.authors as string[]) : []
  return [i.title.title, ...authors]
}

/** Where a title is when the page leaves it out: archived, under another type, or behind a filter. */
function whyHidden(i: UserItem, types: readonly MediaType[]): 'archived' | MediaType | 'filters' {
  if (i.archivedAt) return 'archived'
  if (types.length && !types.includes(i.title.mediaType)) return i.title.mediaType
  return 'filters'
}

/**
 * While the search box narrows the Library: how many match (announced, "no matches" too), the ones the type or
 * filters leave out and where they are (with a way to go there), and how many you could add, jumping down to them
 * (on a phone they're often below the fold).
 */
function SearchLine({
  q,
  count,
  hidden,
  types,
  onShowAll,
  adds,
  addsHeading,
}: {
  q: string
  count: number
  hidden: UserItem[]
  types: readonly MediaType[]
  onShowAll: () => void
  adds: AddCandidates
  addsHeading: RefObject<HTMLHeadingElement | null>
}) {
  const jump = () => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const h = addsHeading.current
    h?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    // Focus follows, so the next Tab lands on the first result rather than back among the posters.
    h?.focus({ preventScroll: true })
  }
  const scope = typesLabel(types)
  const status =
    count > 0
      ? `${count} ${count === 1 ? 'match' : 'matches'} for “${q}”`
      : hidden.length || types.length
        ? `Nothing in ${scope ?? 'these filters'} matches “${q}”`
        : `Nothing in your library matches “${q}”`

  // "Light No Fire is in Games", "2 archived", "3 more hidden by your filters".
  const reasons = [...new Set(hidden.map((i) => whyHidden(i, types)))]
  const one = hidden.length === 1 ? hidden[0].title.title : null
  const n = `${hidden.length}${count > 0 ? ' more' : ''}`
  const where =
    reasons.length !== 1
      ? one
        ? `${one} is elsewhere in your library`
        : `${n} elsewhere in your library`
      : reasons[0] === 'archived'
        ? one
          ? `${one} is archived`
          : `${n} archived`
        : reasons[0] === 'filters'
          ? one
            ? `${one} is hidden by your filters`
            : `${n} hidden by your filters`
          : one
            ? `${one} is in ${typesLabel([reasons[0]])}`
            : `${n} in ${typesLabel([reasons[0]])}`

  const where2 = sourceName(adds.type)
  return (
    <div className="-mt-2 mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted">
      <span role="status">{status}</span>
      {hidden.length > 0 && (
        <button type="button" onClick={onShowAll} className="hit text-accent-ink hover:underline">
          {where}: show {hidden.length === 1 ? 'it' : 'them'}
        </button>
      )}
      {count > 0 && adds.enabled && (adds.loading || adds.list.length > 0) && (
        <button type="button" onClick={jump} className="hit text-accent-ink hover:underline">
          {adds.loading ? `Searching ${where2}…` : `${adds.list.length} to add from ${where2} ↓`}
        </button>
      )}
      {count > 0 && !adds.enabled && (
        <Link to={fullSearchHref(q, adds.type)} className="hit text-accent-ink hover:underline">
          Search {where2} to add more
        </Link>
      )}
    </div>
  )
}
