import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { usePageTitle } from '../lib/usePageTitle'
import { Link, useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { useIsFetching } from '@tanstack/react-query'
import { Check, ChevronDown } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { friendlyError, useProfile, useServiceList, useUpdateProfile } from '../lib/integrations'
import { ShareLinksSettings } from '../components/ShareLinks'
import { PhoneTabsSettings } from '../components/NavSettings'
import { StatusPanel } from '../components/StatusPanel'
import { BackupPanel } from '../components/BackupPanel'
import { useTheme, type Theme } from '../lib/theme'
import { useSlidingIndicator } from '../lib/useSlidingIndicator'
import { inputClass, LoadingRow, Section } from './settingsParts'
import { Connections } from './SettingsConnections'
import { AccountSection } from './SettingsAccount'
import { DefaultCollectionsSection, NotificationsSection } from './SettingsNotifications'
import { Bone, BoneText, Loading } from '../components/Skeleton'

// Regions offered for streaming availability (and, later, game prices).
const COUNTRIES = [
  'US',
  'CA',
  'GB',
  'IE',
  'AU',
  'NZ',
  'DE',
  'AT',
  'CH',
  'FR',
  'BE',
  'NL',
  'ES',
  'PT',
  'IT',
  'SE',
  'NO',
  'DK',
  'FI',
  'PL',
  'BR',
  'MX',
  'AR',
  'IN',
  'JP',
  'KR',
  'SG',
  'ZA',
]
const regionName = (() => {
  try {
    const names = new Intl.DisplayNames(undefined, { type: 'region' })
    return (code: string) => names.of(code) ?? code
  } catch {
    return (code: string) => code
  }
})()

/** Region: streaming services listed, and the stores and currency game prices come from. */
export function RegionSection() {
  const profile = useProfile()
  const update = useUpdateProfile()
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(savedTimer.current), [])

  return (
    <Section
      id="region"
      title="Region"
      description="Sets which streaming services and game stores On Deck checks, and the currency for prices."
    >
      {profile.isLoading ? (
        <LoadingRow label="Loading region" />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Region"
            value={profile.data?.country_code ?? 'US'}
            onChange={async (e) => {
              setError(null)
              setSaved(false)
              try {
                await update({ country_code: e.target.value })
                setSaved(true)
                clearTimeout(savedTimer.current)
                savedTimer.current = setTimeout(() => setSaved(false), 2500)
              } catch (err) {
                setError(friendlyError(err))
              }
            }}
            className={inputClass}
          >
            {COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {regionName(c)}
              </option>
            ))}
          </select>
          <span role="status" className="flex items-center gap-1 text-sm text-good empty:hidden">
            {saved && (
              <>
                <Check className="size-4" /> Saved
              </>
            )}
          </span>
          <span role="alert" className="text-sm text-bad empty:hidden">
            {error ?? ''}
          </span>
        </div>
      )}
    </Section>
  )
}

export function StreamingSection() {
  const profile = useProfile()
  const update = useUpdateProfile()
  const country = profile.data?.country_code
  const list = useServiceList(country)
  const [filter, setFilter] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selected = new Set(profile.data?.streaming_services ?? [])

  async function toggle(name: string) {
    const next = new Set(selected)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    setError(null)
    try {
      await update({ streaming_services: [...next].sort() })
    } catch (err) {
      setError(friendlyError(err))
    }
  }

  const services = list.data?.services ?? []
  const q = filter.trim().toLowerCase()
  // Your services first, then the most popular in your region.
  const ordered = [...services.filter((s) => selected.has(s.name)), ...services.filter((s) => !selected.has(s.name))]
  const matching = q ? ordered.filter((s) => s.name.toLowerCase().includes(q)) : ordered
  // Before "Show all": your services plus the 5 most popular others.
  const visible = q || showAll ? matching : matching.slice(0, selected.size + 5)

  return (
    <Section
      id="streaming"
      title="Streaming services"
      description="Select your streaming services, and On Deck will flag what’s available where."
    >
      {profile.isLoading || list.isLoading ? (
        // The search field, a few service buttons and the count, where each will be.
        <Loading label="Loading services" className="space-y-3">
          <Bone className="h-11 w-full rounded-md sm:h-9" />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {['w-24', 'w-32', 'w-20', 'w-28', 'w-36', 'w-24'].map((w, i) => (
              <div key={i} className="flex h-11 items-center gap-3 rounded-lg border border-line px-2">
                <Bone className="size-7 shrink-0 rounded-md" />
                <BoneText w={w} />
              </div>
            ))}
          </div>
          <BoneText size="xs" w="w-36" />
        </Loading>
      ) : list.error ? (
        <p className="text-sm text-bad">Couldn’t load services: {friendlyError(list.error)}</p>
      ) : (
        <div className="space-y-3">
          <input
            type="search"
            name="service-search"
            autoComplete="off"
            spellCheck={false}
            aria-label="Search streaming services"
            placeholder={`Search ${services.length} services in ${country ? regionName(country) : 'your region'}…`}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className={`${inputClass} w-full`}
          />
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {visible.map((s) => {
              const on = selected.has(s.name)
              return (
                <li key={s.name}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(s.name)}
                    className={`flex h-11 w-full items-center gap-3 rounded-lg border px-2 text-left text-sm transition-colors ${
                      on ? 'border-accent bg-raised text-fg' : 'border-line text-muted hover:border-faint hover:text-fg'
                    }`}
                  >
                    {s.logoUrl ? (
                      <img src={s.logoUrl} alt="" loading="lazy" className="size-7 rounded-md" />
                    ) : (
                      <span className="size-7 rounded-md bg-raised" />
                    )}
                    <span className="flex-1 truncate">{s.name}</span>
                    {on && <Check className="size-4 text-accent-ink" />}
                  </button>
                </li>
              )
            })}
          </ul>
          {!q && matching.length > visible.length && (
            <button type="button" onClick={() => setShowAll(true)} className="text-sm text-muted hover:text-fg">
              Show all {matching.length}
            </button>
          )}
          <p className="text-xs text-faint">{selected.size} selected · Data by JustWatch</p>
          <p role="alert" className="text-sm text-bad empty:hidden">
            {error ?? ''}
          </p>
        </div>
      )}
    </Section>
  )
}

/** "2026-11-23" → "23 Nov 2026" (the commit date; no time zone shift). */
function versionDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const options: { value: Theme; label: string }[] = [
    { value: 'dark', label: 'Dark' },
    { value: 'light', label: 'Light' },
  ]
  const group = useSlidingIndicator<HTMLDivElement>(theme)
  // Radio pattern: one tab stop; arrow keys move and select.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const i = options.findIndex((o) => o.value === theme)
    const next = options[(i + step + options.length) % options.length]
    setTheme(next.value)
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-value="${next.value}"]`)?.focus()
  }
  return (
    // Compact, beside the page title: one switch doesn't need a card. Saved on this device.
    <div
      ref={group}
      role="radiogroup"
      aria-label="Theme (saved on this device)"
      onKeyDown={onKey}
      className="relative inline-flex rounded-lg border border-line bg-bg p-1"
    >
      <span aria-hidden="true" className="slide-ind rounded-md bg-raised" />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          data-value={o.value}
          aria-checked={theme === o.value}
          tabIndex={theme === o.value ? 0 : -1}
          onClick={() => setTheme(o.value)}
          className={clsx(
            'hit relative h-7 rounded-md px-3 text-sm',
            theme === o.value ? 'font-medium text-fg' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Service checks and background jobs: collapsed, since it's for when something looks wrong. Opens for /settings#status. */
function StatusSection({ open }: { open: boolean }) {
  const [isOpen, setOpen] = useState(open)
  // A link to it (open turning true) opens it; worked out while rendering, not in an effect.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setOpen(true)
  }
  return (
    <details
      id="status"
      open={isOpen}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="group scroll-mt-20 border-t border-line pt-5"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-md select-none [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-fg">Status</span>
          <span className="mt-1 block text-sm text-muted">Check that the services and background jobs On Deck relies on are working.</span>
        </div>
        <ChevronDown className="size-4 flex-none text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {isOpen && (
        <div className="pt-3">
          <StatusPanel />
        </div>
      )}
    </details>
  )
}

/**
 * Phone tab bar card. Open on phones, where it applies; collapsed on a computer (md and up, where the sidebar shows),
 * unless a link points at it.
 */
function PhoneTabsSection({ open }: { open: boolean }) {
  const [isOpen, setOpen] = useState(() => open || !window.matchMedia('(min-width: 768px)').matches)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setOpen(true)
  }
  return (
    <details
      id="navigation"
      open={isOpen}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="group scroll-mt-20 rounded-lg border border-line bg-surface"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg p-4 select-none sm:p-5 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <span className="block text-lg font-semibold tracking-tight text-fg">Phone navigation bar</span>
          <span className="mt-1 block text-sm text-muted">
            Choose up to five pages for the bar at the bottom of your phone. Everything else is under More.
          </span>
        </div>
        <ChevronDown className="size-4 flex-none text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="px-4 pb-4 sm:px-5 sm:pb-5">
        <PhoneTabsSettings />
      </div>
    </details>
  )
}

const JUMPS: [id: string, label: string][] = [
  ['account', 'Account'],
  ['connections', 'Connections'],
  ['region', 'Region'],
  ['streaming', 'Streaming'],
  ['notifications', 'Notifications'],
  ['collections', 'Collections'],
  ['navigation', 'Phone navigation bar'],
  ['data', 'Your data'],
]

/** What each part of Settings does once you're signed in, so signed out isn't a blank page. */
const PREVIEW: [title: string, what: string][] = [
  [
    'Connections',
    'Link Plex, Jellyfin or Emby to see what’s on your server, Seerr to request what isn’t, Steam or GOG for your games, and bring your history from Letterboxd, IMDb, Goodreads or StoryGraph.',
  ],
  ['Region and streaming', 'Choose your country and services, so On Deck flags what’s available where.'],
  ['Notifications', 'Get alerts for releases, new seasons and game price drops.'],
  ['Collections', 'Turn the Waitlist, Early Access and Deals collections on or off.'],
  ['Phone navigation bar', 'Choose the pages in the bar at the bottom of your phone.'],
  ['Your data', 'Share your list, or back it up to a file and restore it.'],
]

function SignedOutSettings() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Sign in to use these settings. The theme switch works now.</p>
      <dl className="divide-y divide-line rounded-lg border border-line bg-surface">
        {PREVIEW.map(([title, what]) => (
          <div key={title} className="px-4 py-3">
            <dt className="text-sm font-medium text-fg">{title}</dt>
            <dd className="mt-0.5 text-sm text-pretty text-muted">{what}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Link
          to="/login"
          className="flex h-11 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-fg hover:brightness-105 sm:h-9"
        >
          Sign in
        </Link>
        <Link
          to="/login?mode=sign-up"
          className="flex h-11 items-center rounded-lg border border-line bg-surface px-4 text-sm text-fg hover:border-faint sm:h-9"
        >
          Create an account
        </Link>
      </div>
    </div>
  )
}

/**
 * Scrolls to a section (opening it if it's collapsed) and moves keyboard focus there, so the next Tab carries on
 * from it. Smooth only when motion is welcome.
 */
function jumpTo(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  if (el instanceof HTMLDetailsElement) el.open = true
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
  el.focus({ preventScroll: true })
}

export function Settings() {
  const { user, loading } = useAuth()
  const { hash } = useLocation()
  usePageTitle('Settings')
  // Links like /settings#navigation jump to that section once the cards above it have loaded (so it doesn't
  // land short while they grow). Once per hash.
  const fetching = useIsFetching()
  const jumped = useRef<string | null>(null)
  useEffect(() => {
    if (!hash || loading || fetching > 0 || jumped.current === hash) return
    jumped.current = hash
    // #accounts was Connections' old name, still in links people have saved.
    const t = setTimeout(() => jumpTo(hash === '#accounts' ? 'connections' : hash.slice(1)), 50)
    return () => clearTimeout(t)
  }, [hash, loading, fetching])

  return (
    // Settings reads as one 42rem column. Connections alone widens from 1024px (up to 64rem), where its items are a
    // row of three cards that would be cramped at a third of 42rem.
    <div className="max-w-5xl space-y-6 [&>*]:max-w-2xl lg:[&>#connections]:max-w-none">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Settings</h1>
          <p
            className="mt-1 text-xs text-faint tabular-nums"
            title={`Build ${__APP_VERSION__.build}${__APP_VERSION__.sha ? `, ${__APP_VERSION__.sha}` : ''}`}
          >
            {/^\d/.test(__APP_VERSION__.build) ? 'v' : ''}
            {__APP_VERSION__.build}
            {__APP_VERSION__.date && `, ${versionDate(__APP_VERSION__.date)}`}
          </p>
        </div>
        <ThemeToggle />
      </div>
      {!loading && !user ? (
        <SignedOutSettings />
      ) : (
        <>
          {/* Phones: one row that scrolls sideways. From sm, where most or all of them fit: wrap, so none is cut off. */}
          <nav
            aria-label="Settings sections"
            // On phones the row fades at the right edge, so it's clear there's more to swipe to.
            className="no-scrollbar -mx-4 overflow-x-auto px-4 [mask-image:linear-gradient(to_right,black_calc(100%-3rem),transparent)] sm:mx-0 sm:overflow-visible sm:px-0 sm:[mask-image:none]"
          >
            <ul className="flex gap-1 sm:flex-wrap">
              {JUMPS.map(([id, label]) => (
                <li key={id} className="flex-none">
                  <a
                    href={`#${id}`}
                    onClick={(e) => {
                      e.preventDefault()
                      history.replaceState(null, '', `#${id}`)
                      jumpTo(id)
                    }}
                    className="hit flex h-8 items-center rounded-full border border-line px-2 text-sm whitespace-nowrap text-muted hover:border-accent hover:text-fg"
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <AccountSection />
          <Section bare id="connections" title="Connections" description="Link your media servers, Steam and GOG. Each one is optional.">
            <Connections />
          </Section>
          <RegionSection />
          <StreamingSection />
          <NotificationsSection />
          <DefaultCollectionsSection />
          <PhoneTabsSection open={hash === '#navigation'} />
          <Section id="data" title="Your data">
            <Section sub id="sharing" title="Sharing">
              <ShareLinksSettings />
            </Section>
            <Section
              sub
              id="backup"
              title="Backup and restore"
              description="Save your library, collections and settings to a file, or restore from one. Connections aren’t included."
            >
              <BackupPanel onSetUpAccounts={() => jumpTo('connections')} />
            </Section>
            <StatusSection open={hash === '#status'} />
          </Section>
        </>
      )}
    </div>
  )
}
