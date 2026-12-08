import { useRef, useState } from 'react'
import { usePageTitle } from '../lib/usePageTitle'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Import } from 'lucide-react'
import { HomeSkeleton } from '../components/LazyPage'
import { PosterRow } from '../components/PosterRow'
import { UpNext } from '../components/UpNextCard'
import { ContinueList, WeekList } from '../components/HomeLists'
import { SyncLine } from '../components/SyncLine'
import { RateFinished } from '../components/RateFinished'
import { ImportPrompts } from '../components/ImportPrompts'
import { DEFAULT_DEAL_PCT, continueItems, upNextItems, readyNow, recentlyStalled, deals, readyToStart, thisWeek } from '../lib/home'
import { useItems } from '../lib/library'
import { collectionItems, useCollectionList } from '../lib/collections'
import { useHomePins } from '../lib/navLayout'
import { useProfile } from '../lib/integrations'
import { useNewForYou } from '../lib/newForYou'
import { useFilters } from '../lib/useFilters'
import { plainError } from '../lib/errors'
import { useSnoozed } from '../lib/snooze'
import { useFlipChildren } from '../lib/useFlipChildren'
import { useScrollRoom } from '../lib/useScrollRoom'
import { SampleWelcome } from '../components/SampleWelcome'
import { FinishSetupCard } from '../components/FinishSetupCard'
import { ALL_TYPES, useOnboarding } from '../lib/onboarding'
import { PopularPicks, SearchButton } from '../components/PopularPicks'
import { buttonClass, primaryButtonClass } from './settingsParts'
import { useSampleCardOpen } from '../lib/sampleCard'
import { progressSig, useHomeDismissed, type HomeRow } from '../lib/homeDismiss'
import { cheapest } from '../lib/prices'
import type { UserItem } from '../types'

/**
 * Home answers "what should I do next, and what's changed?" (docs/HOME.md). Browsing, filtering and sorting
 * everything lives on the Library page. Top to bottom: sync line, Up next cards, Continue and Next 7 days as lists,
 * then poster rows: New for you, Recently finished (rate it), Pick it back up?, Ready to start, Deals.
 */
/** Dismiss under a poster: a small faint word, so the posters stay the loudest thing in the row. Inset like the title
 * and year lines above it (PosterCard's px-0.5), so all three start at the same point. */
const underPoster = 'hit mt-1 ml-0.5 text-[11px] text-faint hover:text-fg'

export function Home() {
  const { items: allItems, isLoading, isSample, error } = useItems()
  const profile = useProfile()
  usePageTitle('Home')
  // Home takes only the type pills from the toolbar (?type=…), narrowing every row.
  const [filters] = useFilters()
  const items = filters.types.length ? allItems.filter((i) => filters.types.includes(i.title.mediaType)) : allItems
  const typeParam = filters.types.length ? `&type=${filters.types.join(',')}` : ''
  // Changing the filter shortens the page: don't let that pull the scroll position (and everything on screen) along.
  const rootRef = useRef<HTMLDivElement>(null)
  useScrollRoom(typeParam, rootRef)
  const fresh = useNewForYou(items, isSample)
  // Pick it back up? Each title can be put away for a month (Dismiss).
  const notNow = useSnoozed('stalled', 30)
  // The New for you / Pick it back up? pair: rows slide over when one of them empties.
  const [pairEl, setPairEl] = useState<HTMLDivElement | null>(null)
  useFlipChildren(pairEl)
  const sampleCardOpen = useSampleCardOpen()
  const freshById = new Map(fresh.entries.map((e) => [e.item.id, e]))
  // Up next, Continue, Next 7 days, Ready to start and Deals: dismissed titles stay off until something new happens.
  const gone = useHomeDismissed()
  const { data: onboarding } = useOnboarding()
  const [pinIds] = useHomePins()
  const { list: collectionList } = useCollectionList()
  // Once the empty Home has shown popular picks, it keeps them for this visit: adding the first one shouldn't whisk
  // the rest away mid-choice. "See your Home" moves on.
  const [picking, setPicking] = useState(false)
  if (!picking && !isLoading && !isSample && allItems.length === 0) setPicking(true)

  // Also wait for what you've dismissed (so dismissed titles don't flash up and then leave) and for New for you (so it
  // doesn't arrive late and push Pick it back up? over).
  if (isLoading || !gone.loaded || !fresh.loaded) return <HomeSkeleton />
  if (error)
    return <p className="py-16 text-center text-sm text-bad">{plainError(error, 'Couldn’t load your list. Try reloading the page.')}</p>

  if (!isSample && (allItems.length === 0 || picking)) {
    // What they said they track in the setup guide (all of it if they never said).
    const tracked = onboarding?.data?.types ?? ALL_TYPES
    const started = allItems.length > 0
    // No Finish setup card here: this page already offers the same next steps.
    return (
      <div className="mx-auto max-w-2xl space-y-8 py-12">
        <div className="text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{started ? 'Good start' : 'What do you want to get to?'}</h1>
          <p className="mt-2 text-sm text-muted">
            {started
              ? 'Add a few more, or see your Home.'
              : 'Your library is empty. Search for a movie, show, game or book, or bring what you already have.'}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {started ? (
              <button type="button" onClick={() => setPicking(false)} className={clsx(primaryButtonClass, 'gap-2')}>
                See your Home
              </button>
            ) : (
              <SearchButton className={clsx(primaryButtonClass, 'gap-2')} />
            )}
            <Link to="/welcome?step=library" className={clsx(buttonClass, 'gap-2')}>
              <Import className="size-4" aria-hidden="true" /> Bring your library
            </Link>
          </div>
        </div>
        <PopularPicks types={tracked} limit={8} heading={<h2 className="text-lg font-semibold tracking-tight text-fg">Popular picks</h2>} />
      </div>
    )
  }

  // Dismissed from Up next: off Home's in-progress lists (Continue too) until you next watch, play or change it.
  // Leaving them out before picking means the next title moves up into Up next.
  const active = items.filter((i) => i.progress !== 'in_progress' || !gone.hidden('progress', i, progressSig(i)))
  const cont = continueItems(active)
  // Up next takes the best few; Continue lists the rest of what's in progress that you can pick up now. A show
  // waiting on its next episode (caught up, even with earlier gaps) has nothing to continue until that one is out.
  const up = upNextItems(active)
  const upIds = new Set(up.map((i) => i.id))
  const rest = cont.filter((i) => !upIds.has(i.id) && readyNow(i))
  const week = thisWeek(items)
  // Ready to start: back if it turns up somewhere new (a service, your server, owned) or its priority is set again.
  const readySig = (i: UserItem) =>
    [i.priority, (i.availableVia ?? []).join(','), i.plex ?? '', i.jellyfin ?? '', i.owned ? 'owned' : ''].join('|')
  const ready = readyToStart(items).filter((i) => !gone.hidden('ready', i, readySig(i)))
  const stalled = recentlyStalled(items)
  const dealPct = profile.data?.alert_settings?.deep_discount_pct ?? DEFAULT_DEAL_PCT
  // Pinned collections, each worked out against one shared lookup of the library.
  const pinnedLists = pinIds.map((id) => collectionList.find((c) => c.id === id)).filter((c) => !!c)
  const byId = pinnedLists.length ? new Map(items.map((i) => [i.id, i])) : undefined
  const pinned = pinnedLists.map((c) => ({ c, items: collectionItems(c, items, dealPct, byId) }))
  // Deals: back at a different price (a deeper cut, or a new sale after this one ends).
  const dealSig = (i: UserItem) => {
    const best = i.gamePrice ? cheapest(i.gamePrice) : null
    return best ? `${best.price}` : ''
  }
  const onDeal = deals(items, dealPct).filter((i) => !gone.hidden('deals', i, dealSig(i)))
  const dismissFooter = (row: HomeRow, rowName: string, sig: (i: UserItem) => string) => (item: UserItem) => (
    <button
      type="button"
      onClick={() => gone.dismiss(row, item, sig(item), rowName)}
      aria-label={`Dismiss ${item.title.title} from ${rowName}`}
      title="Remove from this row until something changes"
      className={underPoster}
    >
      Dismiss
    </button>
  )
  const nothingGoingOn = cont.length === 0 && week.length === 0

  return (
    <div ref={rootRef} className="space-y-10">
      {isSample && <SampleWelcome />}
      {!isSample && <FinishSetupCard />}
      {nothingGoingOn && (
        <div className="rounded-xl border border-line bg-surface px-5 py-4">
          <p className="text-sm font-medium text-fg">You’re all caught up.</p>
          <p className="mt-0.5 text-sm text-muted">
            Nothing in progress and nothing out this week.
            {ready.length > 0 ? ' Here’s what’s ready to start.' : ' '}
            {ready.length === 0 && (
              <Link to="/library" className="text-accent-ink hover:underline">
                Browse your Library
              </Link>
            )}
          </p>
        </div>
      )}

      <SyncLine />
      <UpNext items={up} onDismiss={(i) => gone.dismiss('progress', i, progressSig(i), 'Up next')} />
      {/* Wide screens: the rest of what you're in the middle of on the left, what's coming right beside it (each list at most
          36rem, so the two stay together instead of splitting to the page edges). */}
      {(rest.length > 0 || week.length > 0) && (
        <div className="grid items-start gap-10 xl:grid-cols-[repeat(2,minmax(0,36rem))]">
          <ContinueList items={rest} total={cont.length} href={`/library?status=in_progress${typeParam}`} filter={typeParam} />
          <WeekList upcoming={week} href="/calendar?view=month" filter={typeParam} />
        </div>
      )}
      {/* Collections pinned from their own page, in the order pinned, after what's going on now; an empty one stays out
          of the way. */}
      {pinned.map(({ c, items: list }) => (
        <PosterRow key={c.id} title={c.name} hint={c.description || undefined} items={list} href={`/collections/${c.id}`} />
      ))}
      {/* Wide screens: the two short-by-design rows (last 7 days, stalled lately) share a line. The first is only as wide
          as it needs (up to half), so with a title or two each they sit close; with more, the second moves over to make
          room. On their own, either takes the whole line; when one empties, the other slides over (useFlipChildren). */}
      <div
        ref={setPairEl}
        className="relative grid grid-cols-1 items-start gap-10 empty:hidden xl:grid-cols-[fit-content(36rem)_minmax(0,36rem)] xl:gap-x-16 xl:has-[>:only-child]:grid-cols-1"
      >
        <PosterRow
          inset
          title="New for you"
          hint="Last 7 days"
          items={fresh.entries.map((e) => e.item)}
          subline={(item) => freshById.get(item.id)?.label}
          action={
            <button type="button" onClick={fresh.clear} className="hit text-xs text-muted hover:text-fg">
              Clear all
            </button>
          }
          footer={(item) => (
            <button
              type="button"
              onClick={() => fresh.dismiss(item)}
              aria-label={`Dismiss ${item.title.title} from New for you`}
              title="Remove from this row until there’s more news"
              className={underPoster}
            >
              Dismiss
            </button>
          )}
        />
        <PosterRow
          inset
          title="Pick it back up?"
          hint="Stalled in the last 3 months"
          items={stalled.filter((i) => !notNow.hidden(i))}
          href={`/library?status=stalled${typeParam}`}
          footer={(item) => (
            <button
              type="button"
              onClick={() => notNow.snooze(item)}
              aria-label={`Dismiss ${item.title.title} from Pick it back up? for a month`}
              title="Hide from this row for a month"
              className={underPoster}
            >
              Dismiss
            </button>
          )}
        />
      </div>
      {!isSample && <RateFinished items={items} />}
      {!isSample && <ImportPrompts />}
      <PosterRow
        title="Ready to start"
        hint="High priority and already out"
        items={ready}
        href={`/library?status=wanted&priority=high&release=released${typeParam}`}
        footer={dismissFooter('ready', 'Ready to start', readySig)}
      />
      <PosterRow
        title="Deals"
        hint={`Games at a historical low or ${dealPct}%+ off`}
        items={onDeal}
        href="/collections/default-deals"
        footer={dismissFooter('deals', 'Deals', dealSig)}
      />
      {/* The card at the top already says this; the footer note is for after it's closed. */}
      {isSample && !sampleCardOpen && (
        <p className="text-center text-xs text-faint">
          A sample library to try out: mark episodes, change statuses, search it. Changes last until you reload.{' '}
          <Link to="/login" className="hit text-accent-ink hover:underline">
            Sign in
          </Link>{' '}
          to keep your own.
        </p>
      )}
    </div>
  )
}
