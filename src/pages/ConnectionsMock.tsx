// DEV-ONLY MOCKUP (/mock-connections, not in production builds): layouts for Settings → Connections. Static sample data,
// nothing is wired. Version E is the chosen one; A–D are kept for comparison.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import clsx from 'clsx'
import { buttonClass, inputClass, primaryButtonClass, quietButtonClass, Toggle, urlInputProps } from './settingsParts'
import { undoable } from '../lib/toast'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Connections } from './SettingsConnections'

type Id = 'plex' | 'jellyfin' | 'emby' | 'steam' | 'gog'
type Svc = {
  id: Id
  name: string
  blurb: string
  connected?: { to: string; details: string }
  blocked?: string
}

const media: Svc[] = [
  {
    id: 'plex',
    name: 'Plex',
    blurb: 'See what’s on your Plex, sync what you’ve watched, request what isn’t there.',
    connected: { to: 'Home Server', details: 'Signed in as plexfan · 1 of 2 servers' },
  },
  {
    id: 'jellyfin',
    name: 'Jellyfin',
    blurb: 'See what’s on your Jellyfin and sync what you’ve watched.',
    connected: { to: 'NAS', details: 'media.example.com · signed in as admin' },
  },
  {
    id: 'emby',
    name: 'Emby',
    blurb: 'See what’s on your Emby and sync what you’ve watched.',
    blocked: 'On Deck links one of Jellyfin or Emby at a time. Disconnect Jellyfin to add Emby.',
  },
]
const games: Svc[] = [
  {
    id: 'steam',
    name: 'Steam',
    blurb: 'Mark the games you own and track play time.',
    connected: { to: 'GabeFan42', details: '312 games · last checked 2 hours ago' },
  },
  { id: 'gog', name: 'GOG', blurb: 'Mark the games you own on GOG and pick up GOG Galaxy play time.' },
]

// ─── Shared bits ─────────────────────────────────────────────────────────────

function Mark({ name, on }: { name: string; on?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'grid size-9 shrink-0 place-items-center rounded-md text-sm font-semibold',
        on ? 'bg-accent/15 text-accent-ink' : 'bg-raised text-muted',
      )}
    >
      {name.slice(0, 1)}
    </span>
  )
}

function Status({ s }: { s: Svc }) {
  if (s.connected)
    return (
      <span className="flex min-w-0 items-center gap-1 text-sm text-good">
        <Check className="size-3.5 shrink-0" strokeWidth={2.5} />
        <span className="truncate">{s.connected.to}</span>
      </span>
    )
  return <span className="text-sm text-faint">Not connected</span>
}

/** Height-animated reveal (grid 0fr → 1fr). */
function Unfold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      className={clsx(
        'grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none',
        open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
      )}
    >
      <div className="min-h-0 overflow-hidden" inert={!open}>
        {children}
      </div>
    </div>
  )
}

/** What's inside a connected service once opened. */
function Details({ s }: { s: Svc }) {
  const [toggle, setToggle] = useState(true)
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium text-fg">Connected to {s.connected!.to}</p>
        <p className="text-xs text-muted">{s.connected!.details}</p>
      </div>
      {(s.id === 'plex' || s.id === 'jellyfin') && (
        <div className="space-y-1 border-t border-line pt-3">
          <p className="text-sm font-semibold text-fg">
            Requests <span className="font-normal text-faint">· Seerr, optional</span>
          </p>
          {s.id === 'plex' ? (
            <p className="flex items-center gap-1 text-sm text-good">
              <Check className="size-3.5" strokeWidth={2.5} /> requests.example.com
            </p>
          ) : (
            <button type="button" className={clsx(buttonClass, 'mt-1')}>
              <Plus className="size-4" /> Add Seerr
            </button>
          )}
        </div>
      )}
      {s.id === 'steam' && (
        <div className="border-t border-line pt-3">
          <Toggle checked={toggle} onChange={setToggle} label="Suggest your new Steam games on Home" />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <button type="button" className={primaryButtonClass}>
          Import from {s.name}…
        </button>
        {s.id !== 'plex' && s.id !== 'jellyfin' ? (
          <button type="button" className={buttonClass}>
            Check library now
          </button>
        ) : null}
        <button type="button" className={quietButtonClass}>
          Disconnect
        </button>
      </div>
    </div>
  )
}

/** The form behind "+ Add". */
function AddForm({ s, onCancel }: { s: Svc; onCancel: () => void }) {
  if (s.blocked) return <p className="text-sm text-muted">{s.blocked}</p>
  const fields =
    s.id === 'emby'
      ? ['emby.example.com', 'Username', 'Password']
      : s.id === 'jellyfin'
        ? ['jellyfin.example.com']
        : s.id === 'gog'
          ? ['GOG username']
          : []
  const hint: Record<Id, string> = {
    plex: 'Opens Plex to approve On Deck. Nothing to type.',
    jellyfin: 'Needs a public https address, with Quick Connect turned on in Jellyfin.',
    emby: 'Needs a public https address. Your password goes to Emby once.',
    steam: 'Opens Steam to sign in. Your game details must be set to Public.',
    gog: 'GOG has no sign-in for other apps, so On Deck reads your public profile.',
  }
  return (
    <form className="space-y-2" onSubmit={(e) => e.preventDefault()}>
      {fields.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {fields.map((f) => (
            <input
              key={f}
              placeholder={f}
              aria-label={f}
              type={f === 'Password' ? 'password' : 'text'}
              className={clsx(inputClass, 'min-w-0 flex-[1_1_12rem]')}
            />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={primaryButtonClass}>
          Connect {s.name}
        </button>
        <button type="button" onClick={onCancel} className={quietButtonClass}>
          Cancel
        </button>
      </div>
      <p className="text-xs text-faint">{hint[s.id]}</p>
    </form>
  )
}

const groups = [
  { label: 'Media', items: media },
  { label: 'Games', items: games },
]

function useOpen(initial: Id | null = null) {
  const [open, setOpen] = useState<Id | null>(initial)
  return [open, (id: Id) => setOpen((o) => (o === id ? null : id)), () => setOpen(null)] as const
}

// ─── A: Rows that unfold ─────────────────────────────────────────────────────

function VersionA() {
  const [set, setSet] = useState<Set<Id>>(new Set())
  const toggle = (id: Id) =>
    setSet((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const close = () => setSet(new Set())
  const open = { has: (id: Id) => set.has(id) }
  return (
    <div className="space-y-5">
      {groups.map((g) => (
        <div key={g.label} className="space-y-2">
          <h3 className="text-sm font-semibold text-muted">{g.label}</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {g.items.map((s) => {
              const isOpen = open.has(s.id)
              return (
                <li key={s.id}>
                  <div className="flex min-h-16 items-center gap-3 px-4 py-3">
                    <Mark name={s.name} on={!!s.connected} />
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-semibold text-fg">{s.name}</p>
                      <Status s={s} />
                    </div>
                    {s.connected ? (
                      <button
                        type="button"
                        onClick={() => toggle(s.id)}
                        aria-expanded={isOpen}
                        className={clsx(buttonClass, 'border-transparent text-muted')}
                      >
                        Details
                        <ChevronDown className={clsx('size-4 transition-transform', isOpen && 'rotate-180')} />
                      </button>
                    ) : (
                      <button type="button" onClick={() => toggle(s.id)} aria-expanded={isOpen} className={buttonClass}>
                        {isOpen ? <X className="size-4" /> : <Plus className="size-4" />}
                        {isOpen ? 'Close' : 'Add'}
                      </button>
                    )}
                  </div>
                  <Unfold open={isOpen}>
                    <div className="border-t border-line bg-bg/40 px-4 py-4 sm:pl-16">
                      {!s.connected && <p className="mb-3 text-sm text-muted">{s.blurb}</p>}
                      {s.connected ? <Details s={s} /> : <AddForm s={s} onCancel={close} />}
                    </div>
                  </Unfold>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}

// ─── B: Tiles with one panel per group ───────────────────────────────────────

function VersionB() {
  const [open, toggle, close] = useOpen()
  return (
    <div className="space-y-6">
      {groups.map((g) => {
        const sel = g.items.find((s) => s.id === open)
        return (
          <div key={g.label} className="space-y-2">
            <h3 className="text-sm font-semibold text-muted">{g.label}</h3>
            <div className={clsx('grid gap-2', g.items.length === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-3')}>
              {g.items.map((s) => {
                const isOpen = open === s.id
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggle(s.id)}
                    aria-expanded={isOpen}
                    className={clsx(
                      'flex min-h-16 items-center gap-3 rounded-lg border bg-surface px-3 py-3 text-left transition-colors',
                      isOpen ? 'border-accent' : 'border-line hover:border-field',
                      !s.connected && !isOpen && 'border-dashed',
                    )}
                  >
                    <Mark name={s.name} on={!!s.connected} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-fg">{s.name}</span>
                      {s.connected ? (
                        <Status s={s} />
                      ) : (
                        <span className="flex items-center gap-1 text-sm text-accent-ink">
                          <Plus className="size-3.5" /> Add
                        </span>
                      )}
                    </span>
                    <ChevronDown className={clsx('size-4 shrink-0 text-faint transition-transform', isOpen && 'rotate-180')} />
                  </button>
                )
              })}
            </div>
            <Unfold open={!!sel}>
              {sel && (
                <div className="mt-1 rounded-lg border border-line bg-surface p-4">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-fg">{sel.connected ? sel.name : `Add ${sel.name}`}</p>
                      <p className="text-sm text-muted">{sel.blurb}</p>
                    </div>
                    <button
                      type="button"
                      onClick={close}
                      aria-label="Close"
                      className="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:text-fg"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                  {sel.connected ? <Details s={sel} /> : <AddForm s={sel} onCancel={close} />}
                </div>
              )}
            </Unfold>
          </div>
        )
      })}
    </div>
  )
}

// ─── C: Connected first, then an Add row ─────────────────────────────────────

function VersionC() {
  const [open, toggle, close] = useOpen()
  return (
    <div className="space-y-6">
      {groups.map((g) => {
        const on = g.items.filter((s) => s.connected)
        const off = g.items.filter((s) => !s.connected)
        const adding = off.find((s) => s.id === open)
        return (
          <div key={g.label} className="rounded-lg border border-line bg-surface">
            <h3 className="px-4 pt-3.5 text-base font-semibold text-fg">{g.label}</h3>
            <ul className="mt-2 divide-y divide-line border-t border-line">
              {on.map((s) => {
                const isOpen = open === s.id
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => toggle(s.id)}
                      aria-expanded={isOpen}
                      className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-raised/50"
                    >
                      <span className="w-20 shrink-0 font-semibold text-fg">{s.name}</span>
                      <span className="min-w-0 flex-1">
                        <Status s={s} />
                      </span>
                      <ChevronDown className={clsx('size-4 shrink-0 text-faint transition-transform', isOpen && 'rotate-180')} />
                    </button>
                    <Unfold open={isOpen}>
                      <div className="px-4 pb-4 sm:pl-27">
                        <Details s={s} />
                      </div>
                    </Unfold>
                  </li>
                )
              })}
            </ul>
            {off.length > 0 && (
              <div className="border-t border-line px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mr-1 text-sm text-muted">{on.length ? 'Add another' : 'Add'}</span>
                  {off.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggle(s.id)}
                      aria-expanded={open === s.id}
                      className={clsx(
                        'flex h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm sm:h-9',
                        open === s.id ? 'border-accent text-fg' : 'border-dashed border-field text-muted hover:border-accent hover:text-fg',
                      )}
                    >
                      <Plus className="size-3.5" /> {s.name}
                    </button>
                  ))}
                </div>
                <Unfold open={!!adding}>
                  {adding && (
                    <div className="pt-3">
                      <p className="mb-2 text-sm text-muted">{adding.blurb}</p>
                      <AddForm s={adding} onCancel={close} />
                    </div>
                  )}
                </Unfold>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── D: Cards that grow (hybrid of A and B) ──────────────────────────────────

/** Swap state inside a view transition when the browser has one, so the grid reflows smoothly. */
function smoothly(fn: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  if (!d.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return fn()
  d.startViewTransition(() => flushSync(fn))
}

function VersionD() {
  const [open, setOpen] = useState<Id | null>(null)
  const [dirty, setDirty] = useState(false)
  const openRef = useRef<HTMLDivElement>(null)

  const close = () =>
    smoothly(() => {
      setOpen(null)
      setDirty(false)
    })
  const show = (id: Id) =>
    smoothly(() => {
      setOpen(id)
      setDirty(false)
    })

  // Click-away or Escape folds the open card back, unless something has been typed into it.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!dirty && openRef.current && !openRef.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dirty])

  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <div key={g.label} className="space-y-2">
          <h3 className="text-sm font-semibold text-muted">{g.label}</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {g.items.map((s) => {
              const isOpen = open === s.id
              return (
                <div
                  key={s.id}
                  ref={isOpen ? openRef : undefined}
                  style={{ viewTransitionName: `card-${s.id}` }}
                  className={clsx(
                    'rounded-xl border bg-surface',
                    isOpen
                      ? 'border-accent sm:col-span-3'
                      : s.blocked
                        ? 'border-line border-dashed opacity-70'
                        : s.connected
                          ? 'border-line'
                          : 'border-field',
                  )}
                >
                  {isOpen ? (
                    <div className="p-4 sm:p-5">
                      <div className="mb-4 flex items-start justify-between gap-3">
                        <div>
                          <h4 className="text-xl font-semibold tracking-tight text-fg">{s.name}</h4>
                          <p className="mt-0.5 text-sm text-muted">{s.blurb}</p>
                        </div>
                        <button
                          type="button"
                          onClick={close}
                          aria-label={`Close ${s.name}`}
                          className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-raised hover:text-fg sm:size-9"
                        >
                          <X className="size-4" />
                        </button>
                      </div>
                      <div onInput={() => setDirty(true)}>{s.connected ? <Details s={s} /> : <AddForm s={s} onCancel={close} />}</div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => show(s.id)}
                      aria-expanded={false}
                      className="flex h-full w-full sm:min-h-44 flex-col items-center gap-1 rounded-xl px-4 pt-5 pb-4 text-center hover:bg-raised/40"
                    >
                      <span className="text-2xl font-semibold tracking-tight text-fg">{s.name}</span>
                      {s.connected ? (
                        <>
                          <span className="flex max-w-full items-center gap-1 text-sm text-good">
                            <Check className="size-3.5 shrink-0" strokeWidth={2.5} />
                            <span className="truncate">{s.connected.to}</span>
                          </span>
                          <span className="mt-3 flex h-9 items-center sm:mt-auto gap-1 rounded-full border border-line px-3.5 text-sm text-muted">
                            Manage <ChevronDown className="size-4" />
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-sm text-muted">{s.blocked ? 'Jellyfin is connected' : 'Not set up'}</span>
                          <span
                            className={clsx(
                              'mt-3 grid size-12 place-items-center sm:mt-auto rounded-full border',
                              s.blocked ? 'border-line text-faint' : 'border-field text-fg',
                            )}
                            aria-hidden="true"
                          >
                            <Plus className="size-5" strokeWidth={1.5} />
                          </span>
                          <span className="sr-only">Set up {s.name}</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── E: rows on phones, cards that grow in place on wider screens ───────────

const synced: Partial<Record<Id, string>> = { plex: 'Synced 12 min ago', jellyfin: 'Synced 3 min ago', steam: 'Synced 2 hr ago' }

/** Service logos (simple-icons paths, CC0), one colour in On Deck's own palette. */
function Logo({ id, className = 'size-9' }: { id: Id; className?: string }) {
  const path: Record<Id, string> = {
    plex: 'M5 3h5.6l6.9 9-6.9 9H5l6.9-9z',
    jellyfin:
      'M12 .002C8.826.002-1.398 18.537.16 21.666c1.56 3.129 22.14 3.094 23.682 0C25.384 18.573 15.177 0 12 0zm7.76 18.949c-1.008 2.028-14.493 2.05-15.514 0C3.224 16.9 9.92 4.755 12.003 4.755c2.081 0 8.77 12.166 7.759 14.196zM12 9.198c-1.054 0-4.446 6.15-3.93 7.189.518 1.04 7.348 1.027 7.86 0 .511-1.027-2.874-7.19-3.93-7.19z',
    emby: 'M11.041 0c-.007 0-1.456 1.43-3.219 3.176L4.615 6.352l.512.513.512.512-2.819 2.791L0 12.961l1.83 1.848c1.006 1.016 2.438 2.46 3.182 3.209l1.351 1.359.508-.496c.28-.273.515-.498.524-.498.008 0 1.266 1.264 2.794 2.808L12.97 24l.187-.182c.23-.225 5.007-4.95 5.717-5.656l.52-.516-.502-.513c-.276-.282-.5-.52-.496-.53.003-.009 1.264-1.26 2.802-2.783 1.538-1.522 2.8-2.776 2.803-2.785.005-.012-3.617-3.684-6.107-6.193L17.65 4.6l-.505.505c-.279.278-.517.501-.53.497-.013-.005-1.27-1.267-2.793-2.805A449.655 449.655 0 0011.041 0zM9.223 7.367c.091.038 7.951 4.608 7.957 4.627.003.013-1.781 1.056-3.965 2.32a999.898 999.898 0 01-3.996 2.307c-.019.006-.026-1.266-.026-4.629 0-3.7.007-4.634.03-4.625Z',
    steam:
      'M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z',
    gog: 'M7.15 15.24H4.36a.4.4 0 0 0-.4.4v2c0 .21.18.4.4.4h2.8v1.32h-3.5c-.56 0-1.02-.46-1.02-1.030v-3.39c0-.56.46-1.02 1.03-1.02h3.48v1.32zM8.16 11.54c0 .58-.47 1.05-1.05 1.05H2.63v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4H4.39a.4.4 0 0 0-.41.4v2.02c0 .23.18.4.4.4H6v1.35H3.68c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.05-1.04H7.1c.58 0 1.05.47 1.05 1.04v5.86zM21.36 19.36h-1.32v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.42c0-.56.46-1.02 1.03-1.02h5.61v5.44zM21.37 11.54c0 .58-.47 1.05-1.05 1.05h-4.48v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4h-2.03a.4.4 0 0 0-.4.4v2.02c0 .23.18.4.4.4h1.62v1.35H16.9c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.050-1.04h3.43c.58 0 1.05.47 1.05 1.04v5.86zM13.72 4.64h-3.44c-.58 0-1.04.47-1.04 1.04v3.44c0 .58.46 1.04 1.04 1.04h3.44c.57 0 1.04-.46 1.04-1.04V5.68c0-.57-.47-1.04-1.04-1.04m-.3 1.75v2.02a.4.4 0 0 1-.4.4h-2.03a.4.4 0 0 1-.4-.4V6.4c0-.22.17-.4.4-.4H13c.23 0 .4.18.4.4zM12.63 13.92H9.24c-.57 0-1.03.46-1.03 1.02v3.39c0 .57.46 1.03 1.03 1.03h3.39c.57 0 1.03-.46 1.03-1.03v-3.39c0-.56-.46-1.02-1.030-1.02m-.3 1.72v2a.4.4 0 0 1-.4.4v-.01H9.94a.4.4 0 0 1-.4-.4v-1.99c0-.22.18-.4.4-.4h2c.22 0 .4.18.4.4z',
  }
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'grid shrink-0 place-items-center rounded-lg bg-accent/12 text-[color-mix(in_srgb,var(--color-accent-ink)_50%,var(--color-fg))] ring-1 ring-accent/25 ring-inset',
        className,
      )}
    >
      <svg viewBox="0 0 24 24" fill="currentColor" className="size-[58%]">
        <path d={path[id]} />
      </svg>
    </span>
  )
}

/**
 * One item open at a time. Click-away folds it (unless something was typed into it); Escape folds it and puts focus
 * back on its button (with typing in progress, the first Escape only leaves the field). Opening a setup form puts
 * focus in its first field.
 */
function useFoldAway() {
  const [open, setOpen] = useState<Id | null>(null)
  const [dirty, setDirty] = useState(false)
  const ref = useRef<HTMLElement | null>(null)
  const toggles = useRef(new Map<Id, HTMLElement | null>())
  const set = (id: Id | null) =>
    smoothly(() => {
      setOpen(id)
      setDirty(false)
    })
  const close = (focusBack = true) => {
    const was = open
    set(null)
    if (focusBack && was) requestAnimationFrame(() => toggles.current.get(was)?.focus())
  }
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element
      if (t.closest('[data-fold-toggle]')) return // the toggle itself swaps items
      if (!dirty && ref.current && !ref.current.contains(t)) close(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const a = document.activeElement
      const inside = !!a && (a === document.body || !!ref.current?.contains(a) || a === toggles.current.get(open))
      if (!inside) return // e.g. Escape in the search box
      if (dirty && a instanceof HTMLInputElement && ref.current?.contains(a)) return a.blur()
      close()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dirty])
  return {
    open,
    toggle: (id: Id, focusForm = false) => {
      set(open === id ? null : id)
      if (open !== id && focusForm)
        setTimeout(() => ref.current?.querySelector<HTMLElement>('form input, form button[type=submit]')?.focus(), 350)
    },
    close,
    /** Open another item (e.g. Emby's "Manage Jellyfin") and move focus to that item's button. */
    show: (id: Id) => {
      set(id)
      setTimeout(() => toggles.current.get(id)?.focus(), 50)
    },
    ref,
    markDirty: () => setDirty(true),
    toggleProps: (id: Id) => ({ 'data-fold-toggle': id, ref: (el: HTMLElement | null) => void toggles.current.set(id, el) }),
  }
}

/** One line under "Not set up" on cards, so every closed card is three lines tall. */
const tagline: Record<Id, string> = {
  plex: 'Your Plex library',
  jellyfin: 'Your Jellyfin library',
  emby: 'Jellyfin is connected',
  steam: 'Games and play time',
  gog: 'Games and play time',
}

/** Account per service, for the "as …" lines. */
const account: Partial<Record<Id, { line: string; requests?: { to: string; line: string } }>> = {
  plex: { line: 'as plexfan · 1 of 2 servers', requests: { to: 'requests.example.com', line: 'requests as plexfan' } },
  jellyfin: { line: 'media.example.com · as admin' },
  steam: { line: '312 games' },
}

/** A labelled part of an open panel (Server, Requests, Library…), as in the current Settings rows. */
function Part({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="space-y-2 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <p className="text-sm font-semibold text-fg">
        {label}
        {note && <span className="font-normal text-faint"> · {note}</span>}
      </p>
      {children}
    </div>
  )
}

function Connected({ to, line }: { to: string; line?: string }) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-sm font-medium text-good">
        <Check className="size-4 shrink-0" strokeWidth={2} />
        <span className="min-w-0 break-words">Connected to {to}</span>
      </p>
      {line && <p className="pl-5.5 text-xs break-words text-muted">{line}</p>}
    </div>
  )
}

/**
 * Change (only where there's an address to edit) opens it in place; Disconnect is the quiet one and, as on the
 * current page, takes effect after an Undo window.
 */
function ChangeOrDisconnect({ what, address }: { what: string; address?: string }) {
  const [editing, setEditing] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const changeRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])
  const stopEditing = () => {
    setEditing(false)
    requestAnimationFrame(() => changeRef.current?.focus())
  }
  if (editing && address)
    return (
      <form className="space-y-1.5" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor={id} className="block text-xs font-medium text-muted">
          Address
        </label>
        <input
          id={id}
          ref={inputRef}
          defaultValue={address}
          {...urlInputProps}
          name={`${what}-address`}
          // Escape here cancels the edit only; the card stays open.
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              stopEditing()
            }
          }}
          className={clsx(inputClass, 'w-full')}
        />
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button type="submit" className={primaryButtonClass}>
            Save
          </button>
          <button type="button" onClick={stopEditing} className={clsx(quietButtonClass, '-ml-2 hover:text-fg')}>
            Cancel
          </button>
        </div>
      </form>
    )
  return (
    <div className="flex flex-wrap items-center gap-2">
      {address && (
        <button ref={changeRef} type="button" onClick={() => setEditing(true)} aria-label={`Change ${what}`} className={buttonClass}>
          Change
        </button>
      )}
      <button
        type="button"
        aria-label={`Disconnect ${what}`}
        onClick={() => undoable({ message: `Disconnected ${what}`, hide: () => {}, restore: () => {}, commit: async () => {} })}
        className={clsx(quietButtonClass, !address && '-ml-2')}
      >
        Disconnect
      </button>
    </div>
  )
}

/** Everything the current Settings page has for a connected service, in parts. */
function Extras({ s }: { s: Svc }) {
  const [toggle, setToggle] = useState(true)
  const a = account[s.id]
  const media = s.id === 'plex' || s.id === 'jellyfin' || s.id === 'emby'
  return (
    <div className="space-y-3">
      <Part label={media ? 'Server' : 'Account'}>
        <Connected to={s.connected!.to} line={a?.line} />
        <ChangeOrDisconnect what={s.name} address={s.id === 'jellyfin' ? 'media.example.com' : undefined} />
      </Part>
      {media && (
        <Part label="Requests" note="Seerr, optional">
          {a?.requests ? (
            <>
              <Connected to={a.requests.to} line={a.requests.line} />
              <ChangeOrDisconnect what={`Seerr for ${s.name}`} address={a.requests.to} />
            </>
          ) : (
            <form className="space-y-2" onSubmit={(e) => e.preventDefault()}>
              <input placeholder="requests.example.com" aria-label="Seerr address" className={clsx(inputClass, 'w-full')} />
              <button type="submit" className={primaryButtonClass}>
                Connect Seerr
              </button>
              <p className="text-xs text-faint">Lets you request what isn’t on your {s.name} yet.</p>
            </form>
          )}
        </Part>
      )}
      {!media && (
        <>
          <Part label="Library">
            <button type="button" className={buttonClass}>
              Check library now
            </button>
          </Part>
          <Part label="New games">
            <Toggle checked={toggle} onChange={setToggle} label={`Suggest your new ${s.name} games on Home`} />
          </Part>
        </>
      )}
    </div>
  )
}

/** Name's two lines under it on a card. Always two, so every closed card is the same height. */
function StatusLines({ s, withSync = true, open = false }: { s: Svc; withSync?: boolean; open?: boolean }) {
  if (s.connected)
    return (
      <>
        <span className={clsx('min-w-0 items-center gap-1 text-sm text-good', open ? 'hidden' : 'flex')}>
          <Check className="size-3.5 shrink-0" strokeWidth={2.5} />
          <span className="truncate" title={s.connected.to}>
            {s.connected.to}
          </span>
        </span>
        {withSync && <span className="block truncate text-xs text-faint">{synced[s.id]}</span>}
      </>
    )
  return (
    <>
      <span className="block truncate text-sm text-muted">{s.blocked ? 'Not available' : 'Not set up'}</span>
      {withSync && <span className="block truncate text-xs text-faint">{tagline[s.id]}</span>}
    </>
  )
}

function PhoneRows() {
  const f = useFoldAway()
  return (
    <div className="space-y-5 lg:hidden">
      {groups.map((g) => (
        <div key={g.label} className="space-y-2">
          <h3 className="text-sm font-semibold text-muted">{g.label}</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {g.items.map((s) => {
              const isOpen = f.open === s.id
              return (
                <li key={s.id} ref={isOpen ? (el) => void (f.ref.current = el) : undefined} style={{ viewTransitionName: `row-${s.id}` }}>
                  <div className="flex min-h-16 items-center gap-3 px-4 py-3">
                    <Logo id={s.id} className={clsx('size-9', s.blocked && 'opacity-50')} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-baseline justify-between gap-2">
                        <span className={clsx('text-base font-semibold', s.blocked ? 'text-muted' : 'text-fg')}>{s.name}</span>
                        {s.connected && <span className="shrink-0 text-xs text-faint">{synced[s.id]}</span>}
                      </p>
                      <StatusLines s={s} withSync={false} open={isOpen} />
                    </div>
                    {s.blocked && (
                      <button
                        type="button"
                        data-fold-toggle="jellyfin-via-emby"
                        onClick={() => f.show('jellyfin')}
                        className={clsx(buttonClass, 'shrink-0 text-muted hover:text-fg')}
                      >
                        Manage Jellyfin
                      </button>
                    )}
                    {!s.blocked && (
                      <button
                        type="button"
                        {...f.toggleProps(s.id)}
                        onClick={() => f.toggle(s.id, !s.connected)}
                        aria-expanded={isOpen}
                        aria-label={s.connected ? `${s.name} settings` : isOpen ? `Close ${s.name} setup` : `Set up ${s.name}`}
                        className={clsx(buttonClass, 'min-w-11 justify-center px-2.5', s.connected && 'border-transparent text-muted')}
                      >
                        {s.connected ? (
                          <ChevronDown
                            className={clsx('size-5 transition-transform motion-reduce:transition-none', isOpen && 'rotate-180')}
                          />
                        ) : isOpen ? (
                          <X className="size-4" />
                        ) : (
                          <>
                            <Plus className="size-4" /> Set up
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  {isOpen && (
                    <div className="border-t border-line bg-bg/40 px-4 py-4" onInput={f.markDirty}>
                      {s.connected ? (
                        <div className="space-y-3">
                          <button type="button" className={primaryButtonClass}>
                            Import from {s.name}
                          </button>
                          <div className="border-t border-line pt-3">
                            <Extras s={s} />
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="mb-3 text-sm text-muted">{s.blurb}</p>
                          <AddForm s={s} onCancel={() => f.close()} />
                        </>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}

function DesktopCards() {
  const f = useFoldAway()
  return (
    <div className="hidden space-y-6 lg:block">
      {groups.map((g) => (
        <div key={g.label} className="space-y-2">
          <h3 className="text-sm font-semibold text-muted">{g.label}</h3>
          <div className="grid grid-cols-3 items-start gap-3">
            {g.items.map((s) => {
              const isOpen = f.open === s.id
              return (
                <div
                  key={s.id}
                  ref={isOpen ? (el) => void (f.ref.current = el) : undefined}
                  style={{ viewTransitionName: `card-${s.id}` }}
                  className={clsx(
                    'rounded-xl border bg-surface p-3.5',
                    isOpen ? 'border-accent-ink' : s.blocked ? 'border-dashed border-line' : 'border-line',
                  )}
                >
                  <div className="flex items-start gap-3">
                    <Logo id={s.id} className={clsx('size-9', s.blocked && 'opacity-50')} />
                    <div className="min-w-0 flex-1">
                      <p className={clsx('text-lg leading-tight font-semibold', s.blocked ? 'text-muted' : 'text-fg')}>{s.name}</p>
                      <StatusLines s={s} open={isOpen} />
                    </div>
                  </div>
                  <div className="mt-3">
                    {s.connected ? (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          aria-label={`Import from ${s.name}`}
                          className={clsx(buttonClass, 'min-w-0 flex-auto justify-center gap-1.5 px-2.5')}
                        >
                          Import
                        </button>
                        <button
                          type="button"
                          {...f.toggleProps(s.id)}
                          onClick={() => f.toggle(s.id)}
                          aria-expanded={isOpen}
                          aria-label={`${s.name} settings`}
                          className={clsx(
                            buttonClass,
                            'min-w-0 flex-auto justify-center gap-1.5 px-2.5 text-muted hover:text-fg',
                            isOpen && 'border-accent-ink text-fg',
                          )}
                        >
                          Manage
                          <ChevronDown
                            className={clsx('size-4 transition-transform motion-reduce:transition-none', isOpen && 'rotate-180')}
                          />
                        </button>
                      </div>
                    ) : s.blocked ? (
                      <button
                        type="button"
                        data-fold-toggle="jellyfin-via-emby"
                        onClick={() => f.show('jellyfin')}
                        className={clsx(buttonClass, 'w-full justify-center text-muted hover:text-fg')}
                      >
                        Manage Jellyfin
                      </button>
                    ) : (
                      <button
                        type="button"
                        {...f.toggleProps(s.id)}
                        onClick={() => f.toggle(s.id, true)}
                        aria-expanded={isOpen}
                        className={clsx(buttonClass, 'w-full justify-center border-dashed', isOpen && 'border-accent-ink border-solid')}
                      >
                        {isOpen ? (
                          <>
                            <X className="size-4" /> Close
                          </>
                        ) : (
                          <>
                            <Plus className="size-4" /> Set up {s.name}
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  {isOpen && (
                    <div className="mt-3 border-t border-line pt-3" onInput={f.markDirty}>
                      {s.connected ? (
                        <Extras s={s} />
                      ) : (
                        <>
                          <p className="mb-3 text-sm text-muted">{s.blurb}</p>
                          <AddForm s={s} onCancel={() => f.close()} />
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

function VersionE() {
  return (
    <>
      <PhoneRows />
      <DesktopCards />
    </>
  )
}

// ─── Built: the real Settings → Connections with sample data in its own query cache ──────────────────────────

/**
 * ?state=empty shows nothing linked; otherwise Plex (with Seerr), Jellyfin (with Seerr) and Steam are linked.
 * ?state=checking leaves both Seerr checks loading forever, to see their skeletons.
 */
function Built() {
  const [client] = useState(() => {
    const state = new URLSearchParams(location.search).get('state')
    const empty = state === 'empty'
    const q = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
    const u = undefined
    q.setQueryData(['profile', u], {
      seerr_url: empty ? null : 'https://requests.example.com',
      steam_id: empty ? null : '76561198000000000',
      steam_name: empty ? null : 'deckhand',
      steam_sync: true,
      gog_username: null,
      gog_sync: false,
      plex_synced_at: new Date(Date.now() - 12 * 60_000).toISOString(),
      jellyfin_synced_at: new Date(Date.now() - 3 * 60_000).toISOString(),
      steam_synced_at: null,
    })
    q.setQueryData(['plex', u], { linked: !empty, username: 'plexfan' })
    q.setQueryData(['plex-servers', u], {
      servers: [
        { name: 'TulosNAS', owned: true },
        { name: 'Basement', owned: false },
      ],
    })
    q.setQueryData(['seerr-test', u, 'https://requests.example.com'], { ok: true, seerrUser: 'plexfan' })
    q.setQueryData(
      ['jellyfin', u],
      empty
        ? { linked: false, username: null, server: null, url: null, product: null }
        : { linked: true, username: 'admin', server: 'Jellyfin', url: 'https://jellyfin.averylongexamplehost.com', product: 'jellyfin' },
    )
    q.setQueryData(
      ['jellyfin-seerr', u],
      empty
        ? { configured: false, url: null, seerrUser: null }
        : { configured: true, url: 'https://seerr.averylongexamplehost.com', seerrUser: 'admin' },
    )
    if (state === 'checking') {
      // A fetch that never ends keeps each query loading, whatever the component's own enabled flag says.
      for (const key of [
        ['seerr-test', u, 'https://requests.example.com'],
        ['jellyfin-seerr', u],
      ]) {
        q.removeQueries({ queryKey: key, exact: true })
        void q.prefetchQuery({ queryKey: key, queryFn: () => new Promise(() => {}) })
      }
    }
    return q
  })
  return (
    <QueryClientProvider client={client}>
      <Connections />
    </QueryClientProvider>
  )
}

// ─── Page ────────────────────────────────────────────────────────────────────

const versions = [
  { key: 'R', label: 'Built', el: <Built /> },
  { key: 'E', label: 'E · Rows on phone, cards on desktop', el: <VersionE /> },
  { key: 'D', label: 'D · Cards that grow', el: <VersionD /> },
  { key: 'A', label: 'A · Rows that unfold', el: <VersionA /> },
  { key: 'B', label: 'B · Tiles + panel', el: <VersionB /> },
  { key: 'C', label: 'C · Connected first', el: <VersionC /> },
]

export default function ConnectionsMock() {
  const [v, setV] = useState(() => new URLSearchParams(location.search).get('v') ?? 'E')
  const cur = versions.find((x) => x.key === v) ?? versions[0]
  return (
    <div className="max-w-2xl space-y-5">
      <div className="flex flex-wrap gap-2" role="tablist">
        {versions.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={x.key === cur.key}
            onClick={() => setV(x.key)}
            className={clsx(
              'h-9 rounded-full border px-3 text-sm',
              x.key === cur.key ? 'border-accent bg-accent text-accent-fg' : 'border-line text-muted',
            )}
          >
            {x.label}
          </button>
        ))}
      </div>
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-fg">Connections</h2>
          <p className="mt-1 text-sm text-muted">Link your media servers and game stores. Each one is optional.</p>
        </div>
        <div key={cur.key}>{cur.el}</div>
      </section>
    </div>
  )
}
