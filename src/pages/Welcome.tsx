// The user setup guide (docs/ONBOARDING-USER.md, stage 1 of docs/USER-ONBOARDING-BUILD-PLAN.md): a few short steps,
// each skippable, saved on the account after each one so it resumes on any device. Full page, outside the normal
// layout, like the admin guide.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { BookOpen, Check, Film, Gamepad2, Loader2, Tv } from 'lucide-react'
import type { MediaType } from '../types'
import { usePageTitle } from '../lib/usePageTitle'
import { useAuth } from '../lib/auth'
import { useProfile } from '../lib/integrations'
import { usePush } from '../lib/push'
import { freshOnboarding, stepsFor, useOnboarding, useSaveOnboarding, type GuideStep, type Onboarding } from '../lib/onboarding'
import { plainError } from '../lib/errors'
import { RegionSection, StreamingSection } from './Settings'
import { PushControls } from './SettingsNotifications'
import { GuideConnections } from './SettingsConnections'
import { PopularPicks, SearchButton } from '../components/PopularPicks'
import { useItems } from '../lib/library'
import { adminTabsFor, useRole } from '../lib/roles'
import { buttonClass, primaryButtonClass } from './settingsParts'
import { Bone, Loading } from '../components/Skeleton'

const LABEL: Record<GuideStep, string> = {
  types: 'What you track',
  watch: 'Where you watch',
  library: 'Bring your library',
  picks: 'Add a few things',
  notify: 'Stay in the loop',
  done: 'Done',
}

const TYPES: { type: MediaType; label: string; icon: typeof Film }[] = [
  { type: 'movie', label: 'Movies', icon: Film },
  { type: 'tv', label: 'TV shows', icon: Tv },
  { type: 'game', label: 'Games', icon: Gamepad2 },
  { type: 'book', label: 'Books', icon: BookOpen },
]

export function Welcome() {
  usePageTitle('Welcome')
  const { user, loading } = useAuth()
  const { data: progress, isPending } = useOnboarding()
  const save = useSaveOnboarding()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const heading = useRef<HTMLHeadingElement>(null)
  const [failed, setFailed] = useState<string | null>(null)
  // A save on its way: the buttons wait (and say so) rather than seeming to do nothing.
  const [saving, setSaving] = useState<'back' | 'next' | 'skip' | 'finish' | null>(null)
  const profile = useProfile()
  const push = usePush()
  const { role } = useRole()

  const o: Onboarding = progress?.data ?? freshOnboarding()
  // Add a few things is there while the library is empty, and stays once it's been seen here (adding things on it
  // mustn't make it vanish).
  const { allItems, isLoading: itemsLoading } = useItems()
  const [picksSeen, setPicksSeen] = useState(false)
  if (!picksSeen && !itemsLoading && (allItems.length === 0 || o.step === 'picks')) setPicksSeen(true)
  const steps = stepsFor(o.types, picksSeen)
  const at = steps.includes(o.step) ? o.step : steps[0]
  const index = steps.indexOf(at)

  // Opening the guide starts it (so a new account isn't sent here again). It only starts over when asked to
  // (Settings → Account's ?restart=1), keeping what you track; a stray visit to a finished guide changes nothing.
  // The empty Home's Bring your library opens that step (?step=library), picking the guide up again if needed.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !progress?.available) return
    started.current = true
    const restart = searchParams.get('restart') === '1'
    const jump = searchParams.get('step') === 'library'
    if (restart || jump) setSearchParams({}, { replace: true })
    const kept = { types: progress.data?.types ?? freshOnboarding().types }
    if (!progress.data || restart) void save({ ...freshOnboarding(), ...kept, ...(jump ? { step: 'library' } : {}) }).catch(() => undefined)
    else if (jump) void save({ step: 'library', finishedAt: null, dismissedAt: null }).catch(() => undefined)
  }, [progress, save, searchParams, setSearchParams])

  // A new step: back to the top, with focus on its heading.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    window.scrollTo({ top: 0 })
    heading.current?.focus({ preventScroll: true })
  }, [at])

  if (loading || (user && isPending)) return null
  if (!user) return <Navigate to="/login" replace />

  /** Saves; true when it worked. */
  const go = async (patch: Partial<Onboarding>, by?: NonNullable<typeof saving>) => {
    setFailed(null)
    if (by) setSaving(by)
    try {
      await save(patch)
      return true
    } catch (err) {
      setFailed(plainError(err, 'Couldn’t save that. Try again.'))
      return false
    } finally {
      if (by) setSaving(null)
    }
  }
  const next = (skip = false) => {
    if (saving) return
    const nextStep = steps[Math.min(index + 1, steps.length - 1)]
    void go(
      { step: nextStep, skipped: skip ? [...new Set([...o.skipped, at])] : o.skipped.filter((s) => s !== at) },
      skip ? 'skip' : 'next',
    )
  }
  const back = () => !saving && void go({ step: steps[Math.max(index - 1, 0)] }, 'back')
  // Home only once it's saved, or the guide would come back.
  const finish = async () => {
    if (saving) return
    if (await go({ finishedAt: new Date().toISOString() }, 'finish')) navigate('/', { replace: true })
  }
  // A tick on the rail only where a step left something behind (skipping, or Continue on its own, isn't "done").
  const services = profile.data?.streaming_services?.length ?? 0
  const brought = Object.values(o.imported).reduce((a, n) => a + n, 0)
  const result: Record<GuideStep, boolean> = {
    types: true,
    watch: services > 0,
    library: brought > 0,
    picks: allItems.length > 0,
    notify: push.enabled,
    done: false,
  }
  const spin = (by: NonNullable<typeof saving>) => saving === by && <Loader2 className="size-4 animate-spin" aria-hidden="true" />

  return (
    <div className="mx-auto w-full max-w-4xl md:mt-6">
      <div className="mb-6 flex items-center justify-between gap-4">
        <p className="text-sm text-muted">Setting up your On Deck</p>
        {at !== 'done' && (
          <Link to="/" className="hit text-sm text-muted hover:text-fg">
            Finish later
          </Link>
        )}
      </div>

      <div className="grid gap-8 md:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="Setup steps" className="hidden md:block">
          <ol className="space-y-0.5">
            {steps.map((s, i) => (
              <li key={s}>
                <button
                  type="button"
                  onClick={() => void go({ step: s })}
                  aria-current={at === s ? 'step' : undefined}
                  className={clsx(
                    'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm',
                    at === s ? 'bg-raised text-fg' : 'text-muted hover:text-fg',
                  )}
                >
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                    {i < index && !o.skipped.includes(s) && result[s] && <Check className="size-4 text-good" aria-label="Done" />}
                  </span>
                  <span className="min-w-0 flex-1">{LABEL[s]}</span>
                  {i < index && o.skipped.includes(s) && <span className="text-xs text-faint">Skipped</span>}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        {/* Bring your library holds Settings' connection cards, which want the full width. */}
        <div className={clsx('min-w-0 space-y-6', at !== 'library' && 'max-w-xl')}>
          {at !== 'done' && (
            <p className="text-xs text-faint md:hidden">
              Step {index + 1} of {steps.length - 1}
            </p>
          )}
          {at === 'types' && <TypesStep heading={heading} types={o.types} onChange={(types) => void go({ types })} />}
          {at === 'watch' && <WatchStep heading={heading} />}
          {at === 'library' && <LibraryStep heading={heading} o={o} />}
          {at === 'picks' && <PicksStep heading={heading} types={o.types} />}
          {at === 'notify' && <NotifyStep heading={heading} />}
          {at === 'done' && <DoneStep heading={heading} o={o} admin={adminTabsFor(role).includes('services')} />}

          {failed && (
            <p role="alert" className="text-sm text-bad">
              {failed}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            {index > 0 && (
              <button type="button" onClick={back} aria-disabled={!!saving || undefined} className={buttonClass}>
                {spin('back')} Back
              </button>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {at === 'done' ? (
                <button type="button" onClick={() => void finish()} aria-disabled={!!saving || undefined} className={primaryButtonClass}>
                  {spin('finish')} Go to Home
                </button>
              ) : (
                <>
                  {at !== 'types' && (
                    <button type="button" onClick={() => next(true)} aria-disabled={!!saving || undefined} className={buttonClass}>
                      {spin('skip')} Skip
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => next()}
                    disabled={!o.types.length}
                    aria-disabled={!!saving || undefined}
                    className={primaryButtonClass}
                  >
                    {spin('next')} Continue
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Heading({ heading, title, children }: { heading: RefObject<HTMLHeadingElement | null>; title: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-fg outline-none">
        {title}
      </h1>
      <p className="max-w-xl text-pretty text-muted">{children}</p>
    </div>
  )
}

function TypesStep({
  heading,
  types,
  onChange,
}: {
  heading: RefObject<HTMLHeadingElement | null>
  types: MediaType[]
  onChange: (types: MediaType[]) => void
}) {
  const toggle = (t: MediaType) => onChange(types.includes(t) ? types.filter((x) => x !== t) : [...types, t])
  return (
    <>
      <Heading heading={heading} title="What do you track?">
        Pick any. This only decides what the next steps ask about; everything stays in On Deck.
      </Heading>
      <div className="grid grid-cols-2 gap-3">
        {TYPES.map(({ type, label, icon: Icon }) => {
          const on = types.includes(type)
          return (
            <button
              key={type}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(type)}
              className={clsx(
                'flex h-24 flex-col items-start justify-between rounded-lg border p-4 text-left transition-[border-color,color,background-color,transform] duration-150 active:scale-[0.97]',
                on ? 'border-accent bg-raised text-fg' : 'border-line text-muted hover:border-faint hover:text-fg',
              )}
            >
              <span className="flex w-full items-center justify-between">
                <Icon className="size-5" aria-hidden="true" />
                {on && <Check className="size-4 text-accent-ink" aria-hidden="true" />}
              </span>
              <span className="text-sm font-medium">{label}</span>
            </button>
          )
        })}
      </div>
      {!types.length && <p className="text-sm text-muted">Pick at least one to carry on.</p>}
    </>
  )
}

function WatchStep({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  return (
    <>
      <Heading heading={heading} title="Where you watch">
        Where to watch then lists your services first, and Home can tell you when something you want lands on one.
      </Heading>
      <div className="space-y-6">
        <RegionSection />
        <StreamingSection />
      </div>
    </>
  )
}

/** What each source's count is called on the guide (the keys useCountForGuide saves under). */
const SOURCE_NAME: Record<string, string> = {
  plex: 'Plex',
  jellyfin: 'Jellyfin or Emby',
  steam: 'Steam',
  gog: 'GOG',
  letterboxd: 'Letterboxd',
  imdb: 'IMDb',
  goodreads: 'Goodreads',
  storygraph: 'StoryGraph',
}

function LibraryStep({ heading, o }: { heading: RefObject<HTMLHeadingElement | null>; o: Onboarding }) {
  const added = Object.entries(o.imported).filter(([, n]) => n > 0)
  return (
    <>
      <Heading heading={heading} title="Bring your library">
        Start with what you already have. Connect a media server or game store, or bring a file from another tracker. You pick what goes in
        before anything is added, and all of it is optional.
      </Heading>
      {added.length > 0 && (
        <p role="status" className="flex items-start gap-2 text-sm text-fg">
          <Check className="mt-0.5 size-4 shrink-0 text-good" aria-hidden="true" />
          <span>
            Added so far:{' '}
            {added.map(([s, n], i) => (
              <span key={s}>
                {i > 0 && ', '}
                {SOURCE_NAME[s] ?? s} <span className="tabular-nums">{n}</span>
              </span>
            ))}
            .
          </span>
        </p>
      )}
      <GuideConnections types={o.types} />
    </>
  )
}

function PicksStep({ heading, types }: { heading: RefObject<HTMLHeadingElement | null>; types: MediaType[] }) {
  const popular = types.filter((t) => t !== 'book')
  return (
    <>
      <Heading heading={heading} title="Add a few things">
        Tap anything you want to get to and it goes in as Want to {wantVerb(types)}. Search for anything else.
      </Heading>
      <SearchButton className={clsx(buttonClass, 'w-fit gap-2')} />
      {popular.length > 0 && (
        <PopularPicks types={popular} count heading={<h2 className="text-sm font-semibold text-muted">Popular picks</h2>} />
      )}
    </>
  )
}

/** "watch, play or read", for what they track. */
function wantVerb(types: MediaType[]): string {
  const verbs = [...new Set(types.map((t) => (t === 'game' ? 'play' : t === 'book' ? 'read' : 'watch')))]
  return verbs.length > 1 ? `${verbs.slice(0, -1).join(', ')} or ${verbs[verbs.length - 1]}` : verbs[0]
}

function NotifyStep({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  return (
    <>
      <Heading heading={heading} title="Stay in the loop">
        On Deck can tell you when a new episode of something you watch is out, when something you want gets a release date, and when a game
        on your list drops in price.
      </Heading>
      <PushControls />
      <p className="text-sm text-faint">Other phones and computers are turned on from Settings on each one.</p>
    </>
  )
}

const listOf = (parts: string[]) => new Intl.ListFormat(undefined, { type: 'conjunction' }).format(parts)

function DoneStep({ heading, o, admin }: { heading: RefObject<HTMLHeadingElement | null>; o: Onboarding; admin: boolean }) {
  const profile = useProfile()
  const push = usePush()
  const services = profile.data?.streaming_services?.length ?? 0
  const watch = o.types.includes('movie') || o.types.includes('tv')
  const brought = Object.values(o.imported).reduce((a, n) => a + n, 0)
  const summary = [
    brought > 0 && `${brought} ${brought === 1 ? 'title' : 'titles'} brought in`,
    watch && services > 0 && `${services} streaming ${services === 1 ? 'service' : 'services'}`,
    push.enabled && 'notifications on this device',
  ].filter(Boolean) as string[]

  if (profile.isLoading)
    return (
      <Loading label="Loading">
        <Bone className="h-32 rounded-lg" />
      </Loading>
    )
  return (
    <>
      <Heading heading={heading} title="You’re set">
        {summary.length ? `Set up: ${listOf(summary)}.` : 'Nothing extra set up, and that’s fine.'} Add what you’re watching, playing and
        reading from the search bar.
      </Heading>
      <ul className="space-y-3 text-sm">
        <li>
          <span className="text-fg">Up next</span> <span className="text-muted">on Home is what to watch, play or read next.</span>
        </li>
        {/* A keyboard tip: not for phones. */}
        <li className="[@media(pointer:coarse)]:hidden">
          <kbd className="rounded border border-line px-1.5 py-0.5 font-mono text-xs text-fg">/</kbd>{' '}
          <span className="text-muted">searches from anywhere.</span>
        </li>
        <li>
          <span className="text-fg">Settings</span> <span className="text-muted">changes any of this, and runs this guide again.</span>
        </li>
      </ul>
      {/* Whoever runs this On Deck has a second guide: the keys that make games, books and prices work for everyone. */}
      {admin && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3">
          <p className="text-sm text-fg">
            Next: set up games, books and prices <span className="text-muted">for everyone here, in Admin.</span>
          </p>
          <Link to="/admin/setup" className={buttonClass}>
            Open the admin guide
          </Link>
        </div>
      )}
    </>
  )
}
