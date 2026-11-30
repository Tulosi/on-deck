// The frame Settings → Connections draws each service in: rows that unfold on phones and tablets, cards that grow
// in place from 1024px. Any number can be open at once.
import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { SkelDot, SkelField, SkelText, Skeleton, skelPulse } from '../components/Skeleton'
import { Link, useLocation } from 'react-router-dom'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import clsx from 'clsx'
import { buttonClass, primaryButtonClass } from './settingsParts'
import { ago } from '../components/SyncLine'

export type ConnId = 'plex' | 'jellyfin' | 'emby' | 'steam' | 'gog'
const ids: ConnId[] = ['plex', 'jellyfin', 'emby', 'steam', 'gog']

/** The visible one of an item's buttons (phones and cards each have their own). */
const visible = (els: Set<HTMLElement> | undefined) => [...(els ?? [])].find((el) => el.getClientRects().length > 0)

type Fold = {
  isOpen: (id: ConnId) => boolean
  toggle: (id: ConnId, focusSetup?: boolean) => void
  /** Close one item; `focusBack` puts focus on its button (for when the control that had focus goes away). */
  close: (id: ConnId, focusBack?: boolean) => void
  /** Open an item without moving focus (returning from Steam's sign-in). */
  openItem: (id: ConnId) => void
  itemRef: (id: ConnId) => (el: HTMLElement | null) => void
  toggleRef: (id: ConnId) => (el: HTMLElement | null) => void
}

const FoldContext = createContext<Fold | null>(null)

export function useFold() {
  const f = useContext(FoldContext)
  if (!f) throw new Error('useFold outside ConnectionsFold')
  return f
}

/**
 * Any number of items can be open; each stays open until it's closed with its own button (or Escape inside it).
 * Nothing is remembered: leaving Settings and coming back starts with all of them closed. Escape in a text field only
 * leaves the field, so typing isn't thrown away. Opening a setup puts focus on its first field or Connect button.
 * /settings#plex (etc.) opens that item.
 *
 * No view transition here on purpose: the page-wide snapshot crossfade drew each card's old and new picture over
 * each other while it resized. The panel's own CSS transition does the opening instead (see ConnectionItem).
 */
export function ConnectionsFold({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<ReadonlySet<ConnId>>(() => new Set())
  const items = useRef(new Map<ConnId, HTMLElement>())
  const toggles = useRef(new Map<ConnId, Set<HTMLElement>>())
  const { hash } = useLocation()

  const change = useCallback((id: ConnId, on: boolean) => {
    setOpen((cur) => {
      if (cur.has(id) === on) return cur
      const next = new Set(cur)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  const fold = useMemo<Fold>(() => {
    const focusToggle = (id: ConnId) => requestAnimationFrame(() => visible(toggles.current.get(id))?.focus())
    return {
      isOpen: (id) => open.has(id),
      toggle: (id, focusSetup = false) => {
        const opening = !open.has(id)
        change(id, opening)
        if (opening && focusSetup)
          setTimeout(() => items.current.get(id)?.querySelector<HTMLElement>('[data-setup-focus], form input, form button[type=submit]')?.focus(), 60)
      },
      close: (id, focusBack = true) => {
        change(id, false)
        if (focusBack) focusToggle(id)
      },
      openItem: (id) => change(id, true),
      itemRef: (id) => (el) => {
        if (el) items.current.set(id, el)
        else items.current.delete(id)
      },
      toggleRef: (id) => (el) => {
        const s = toggles.current.get(id) ?? new Set<HTMLElement>()
        toggles.current.set(id, s)
        if (el) s.add(el)
        else for (const x of s) if (!x.isConnected) s.delete(x)
      },
    }
  }, [open, change])

  useEffect(() => {
    const id = hash.slice(1) as ConnId
    if (ids.includes(id)) change(id, true)
  }, [hash, change])

  useEffect(() => {
    if (open.size === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const a = document.activeElement as HTMLElement | null
      if (!a) return
      // The open item that has focus (in it, or on its button); Escape elsewhere (e.g. the search box) is left alone.
      const id = [...open].find((x) => items.current.get(x)?.contains(a) || toggles.current.get(x)?.has(a))
      if (!id) return
      if (a instanceof HTMLInputElement && a.type !== 'checkbox' && a.type !== 'radio' && items.current.get(id)?.contains(a)) return a.blur()
      fold.close(id)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, fold])

  return <FoldContext.Provider value={fold}>{children}</FoldContext.Provider>
}

/** A titled group of items: a bordered list on phones, a row of three cards from 1024px. */
export function ConnectionGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-muted">{title}</h3>
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface lg:grid lg:grid-cols-3 lg:items-start lg:gap-3 lg:divide-y-0 lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent">
        {children}
      </ul>
    </div>
  )
}

/** Service logos (simple-icons paths, CC0; Plex's chevron drawn here), one colour in On Deck's own palette. */
const logoPaths: Record<ConnId, string> = {
  plex: 'M5 3h5.6l6.9 9-6.9 9H5l6.9-9z',
  jellyfin:
    'M12 .002C8.826.002-1.398 18.537.16 21.666c1.56 3.129 22.14 3.094 23.682 0C25.384 18.573 15.177 0 12 0zm7.76 18.949c-1.008 2.028-14.493 2.05-15.514 0C3.224 16.9 9.920 4.755 12.003 4.755c2.081 0 8.77 12.166 7.759 14.196zM12 9.198c-1.054 0-4.446 6.15-3.930 7.189.518 1.04 7.348 1.027 7.86 0 .511-1.027-2.874-7.19-3.93-7.19z',
  emby: 'M11.041 0c-.007 0-1.456 1.43-3.219 3.176L4.615 6.352l.512.513.512.512-2.819 2.791L0 12.961l1.83 1.848c1.006 1.016 2.438 2.46 3.182 3.209l1.351 1.359.508-.496c.28-.273.515-.498.524-.498.008 0 1.266 1.264 2.794 2.808L12.97 24l.187-.182c.23-.225 5.007-4.95 5.717-5.656l.52-.516-.502-.513c-.276-.282-.5-.52-.496-.53.003-.009 1.264-1.26 2.802-2.783 1.538-1.522 2.8-2.776 2.803-2.785.005-.012-3.617-3.684-6.107-6.193L17.65 4.6l-.505.505c-.279.278-.517.501-.53.497-.013-.005-1.27-1.267-2.793-2.805A449.655 449.655 0 0011.041 0zM9.223 7.367c.091.038 7.951 4.608 7.957 4.627.003.013-1.781 1.056-3.965 2.32a999.898 999.898 0 01-3.996 2.307c-.019.006-.026-1.266-.026-4.629 0-3.7.007-4.634.03-4.625Z',
  steam:
    'M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z',
  gog: 'M7.15 15.24H4.36a.4.4 0 0 0-.4.4v2c0 .21.18.4.4.4h2.8v1.32h-3.5c-.56 0-1.02-.46-1.02-1.030v-3.39c0-.56.46-1.02 1.03-1.02h3.48v1.32zM8.16 11.54c0 .58-.47 1.05-1.05 1.05H2.63v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4H4.39a.4.4 0 0 0-.41.4v2.02c0 .23.18.4.4.4H6v1.35H3.68c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.05-1.04H7.1c.58 0 1.05.47 1.05 1.04v5.86zM21.36 19.36h-1.32v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.42c0-.56.46-1.02 1.03-1.020h5.61v5.44zM21.37 11.54c0 .58-.47 1.05-1.05 1.05h-4.48v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4h-2.03a.4.4 0 0 0-.4.4v2.02c0 .23.18.4.4.4h1.62v1.35H16.9c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.050-1.04h3.43c.58 0 1.05.47 1.05 1.04v5.86zM13.72 4.64h-3.44c-.58 0-1.04.47-1.04 1.04v3.44c0 .58.46 1.04 1.04 1.04h3.44c.57 0 1.04-.46 1.04-1.04V5.68c0-.57-.47-1.04-1.04-1.04m-.3 1.75v2.02a.4.4 0 0 1-.4.4h-2.03a.4.4 0 0 1-.4-.4V6.4c0-.22.17-.4.4-.4H13c.23 0 .4.18.4.4zM12.63 13.92H9.24c-.57 0-1.03.46-1.03 1.02v3.39c0 .57.46 1.03 1.03 1.03h3.39c.57 0 1.03-.46 1.03-1.03v-3.39c0-.56-.46-1.02-1.030-1.02m-.3 1.72v2a.4.4 0 0 1-.4.4v-.01H9.94a.4.4 0 0 1-.4-.4v-1.99c0-.22.18-.4.4-.4h2c.22 0 .4.18.4.4z',
}

/** One logo, or two side by side for a slot that takes either (Jellyfin or Emby). */
function Logo({ ids }: { ids: ConnId[] }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 group-data-[blocked]:opacity-50 items-center justify-center gap-0.5 rounded-lg bg-accent/12 text-[color-mix(in_srgb,var(--color-accent-ink)_50%,var(--color-fg))] ring-1 ring-accent/25 ring-inset"
    >
      {ids.map((x) => (
        <svg key={x} viewBox="0 0 24 24" fill="currentColor" className={ids.length > 1 ? 'size-[38%]' : 'size-[58%]'}>
          <path d={logoPaths[x]} />
        </svg>
      ))}
    </span>
  )
}

export type ItemState =
  | { kind: 'loading' }
  /** `synced`: when it last synced (null: not yet). `line`: the account details, shown in full when open. */
  | { kind: 'connected'; to: string; line?: string; synced: string | null; importTo: string }
  | { kind: 'setup' }
  /** Can't be set up while another is linked (Emby while Jellyfin is): `note` says what to do. */
  | { kind: 'blocked'; note: string }

/**
 * One service. Closed, every item is the same height: its name, two one-line status lines, and one row of buttons
 * (cards) or one trailing button (rows). Open, the panel under it holds `children`.
 */
export function ConnectionItem({
  id,
  name,
  logo = [id],
  setupName = name,
  tagline,
  blurb,
  state,
  children,
}: {
  id: ConnId
  name: string
  /** Logos in the tile (default: this item's own). */
  logo?: ConnId[]
  /** For the cards' "Set up …" button; '' for just "Set up" when the name is long. */
  setupName?: string
  /** Second line while not set up ("Your Plex library"). */
  tagline: string
  /** Shown above the setup form. */
  blurb: string
  state: ItemState
  children?: ReactNode
}) {
  const f = useFold()
  const isOpen = f.isOpen(id) && state.kind !== 'loading' && state.kind !== 'blocked'
  const connected = state.kind === 'connected'
  const blocked = state.kind === 'blocked'
  const btn = 'min-w-0 flex-auto justify-center gap-1.5 px-2.5'
  const synced = state.kind === 'connected' ? (state.synced ? `Synced ${ago(state.synced)}` : 'Not synced yet') : null
  const toggle = { 'data-fold-toggle': id, ref: f.toggleRef(id), 'aria-expanded': isOpen } as const

  return (
    <li
      data-blocked={blocked || undefined}
      ref={f.itemRef(id)}
      id={id}
      tabIndex={-1}
      className={clsx(
        'group scroll-mt-20 outline-none lg:rounded-xl lg:border lg:bg-surface lg:p-3.5',
        blocked ? 'lg:border-dashed lg:border-line' : 'lg:border-line',
      )}
    >
      <div className="flex min-h-16 items-center gap-3 px-4 py-3 lg:min-h-0 lg:items-start lg:p-0">
        <Logo ids={logo} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <h4 className={clsx('truncate text-base font-semibold lg:text-lg lg:leading-tight', blocked ? 'text-muted' : 'text-fg')}>{name}</h4>
            {/* Rows: the sync time sits beside the name. */}
            {synced && <span className="shrink-0 text-xs text-faint lg:hidden">{synced}</span>}
          </div>
          {state.kind === 'loading' ? (
            <>
              <Skeleton as="span" label={`Loading ${name}`} className="block">
                <SkelText className="w-36 max-w-full text-sm" />
              </Skeleton>
              <span className="block truncate text-xs text-faint">{tagline}</span>
            </>
          ) : connected ? (
            // The same open or closed, so the buttons under it (and the row's chevron) stay exactly where they were.
            <>
              <span className="flex min-w-0 items-center gap-1 text-sm text-good">
                <Check className="size-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                <span className="truncate" title={state.line ? `${state.to} · ${state.line}` : state.to}>
                  <span className="sr-only">Connected to </span>
                  {state.to}
                </span>
              </span>
              {/* Cards: the sync time is the second line. */}
              <span className="hidden truncate text-xs text-faint lg:block">{synced}</span>
            </>
          ) : blocked ? (
            <>
              {/* Rows have room for the whole sentence; cards say it in the button row. */}
              <span className="block text-sm text-muted lg:hidden">{state.note}</span>
              <span className="hidden truncate text-sm text-muted lg:block">Not available</span>
              <span className="hidden truncate text-xs text-faint lg:block">{tagline}</span>
            </>
          ) : (
            <>
              <span className="block truncate text-sm text-muted">Not set up</span>
              <span className="block truncate text-xs text-faint">{tagline}</span>
            </>
          )}
        </div>
        {/* Rows: one trailing button. */}
        <div className="shrink-0 lg:hidden">
          {state.kind !== 'loading' && !blocked && (
                <button
                  type="button"
                  {...toggle}
                  onClick={() => f.toggle(id, !connected)}
                  aria-label={connected ? `${name} settings` : isOpen ? `Close ${name} setup` : `Set up ${name}`}
                  // Setup keeps one width open or closed ("Set up" / "Close"), so the button doesn't move under the pointer.
                  className={clsx(buttonClass, 'justify-center px-2.5', connected ? 'min-w-11 border-transparent text-muted' : 'min-w-24')}
                >
                  {connected ? (
                    <ChevronDown className={clsx('size-5 transition-transform duration-200 motion-reduce:transition-none', isOpen && 'rotate-180')} />
                  ) : isOpen ? (
                    <>
                      <X className="size-4" /> Close
                    </>
                  ) : (
                    <>
                      <Plus className="size-4" /> Set up
                    </>
                  )}
                </button>
              )}
        </div>
      </div>
      {/* Cards: a row of buttons under the name. */}
      <div className="mt-3 hidden h-9 gap-2 lg:flex">
        {connected ? (
          <>
            <Link to={state.importTo} aria-label={`Import from ${name}`} className={clsx(buttonClass, btn)}>
              Import
            </Link>
            <button
              type="button"
              {...toggle}
              onClick={() => f.toggle(id)}
              aria-label={`${name} settings`}
              className={clsx(buttonClass, btn, 'text-muted hover:text-fg', isOpen && 'text-fg')}
            >
              Manage
              <ChevronDown className={clsx('size-4 transition-transform duration-200 motion-reduce:transition-none', isOpen && 'rotate-180')} />
            </button>
          </>
        ) : blocked ? (
          <p className="flex items-center text-[13px] leading-[18px] text-balance text-muted">{state.note}</p>
        ) : state.kind === 'setup' ? (
          <button
            type="button"
            {...toggle}
            onClick={() => f.toggle(id, true)}
            className={clsx(buttonClass, 'w-full justify-center border-dashed', isOpen && 'border-solid')}
          >
            {isOpen ? (
              <>
                <X className="size-4" /> Close
              </>
            ) : (
              <>
                <Plus className="size-4" /> Set up{setupName && ` ${setupName}`}
              </>
            )}
          </button>
        ) : null}
      </div>
      {isOpen && (
        // Opening: the panel's height grows from nothing and its content fades in (real layout, so the cards and
        // headings below move with it and nothing is drawn twice). Closing is instant: exits shouldn't make you wait.
        <div className="grid grid-cols-[minmax(0,1fr)] grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-200 starting:grid-rows-[0fr] starting:opacity-0 motion-reduce:transition-none">
        <div className="min-h-0 overflow-clip [overflow-clip-margin:6px]">
        <div className="border-t border-line bg-bg/40 px-4 py-4 lg:mt-3 lg:bg-transparent lg:px-0 lg:pt-3 lg:pb-0">
          {connected ? (
            <div className="space-y-3">
              <Link to={state.importTo} className={clsx(primaryButtonClass, 'w-fit lg:hidden')}>
                Import from {name}
              </Link>
              <div className="space-y-3 border-t border-line pt-3 lg:border-t-0 lg:pt-0">{children}</div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted">{blurb}</p>
              {children}
            </div>
          )}
        </div>
        </div>
        </div>
      )}
    </li>
  )
}

/** A labelled part of an open panel (Server, Requests, Library…). */
export function Part({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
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

/**
 * Text with long addresses in it ("seerr.example-long-name.com"): a line may break after each dot or slash, so a
 * host wraps at a sensible place, and anywhere as a last resort, instead of running out of its card.
 */
export function Breakable({ text }: { text: string }) {
  const parts = text.split(/(?<=[./])/)
  return (
    <span className="[overflow-wrap:anywhere]">
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {p}
        </Fragment>
      ))}
    </span>
  )
}

/** "✓ Connected to <name>" with the account and details on a smaller line under it. */
/** `Connected` while it loads: the check's dot and the two lines, greeked, at their real sizes. */
export function ConnectedSkeleton({ label, line = true }: { label: string; line?: boolean }) {
  return (
    <Skeleton label={label} className="min-w-0">
      <span className="flex items-start gap-1.5 text-sm">
        <SkelDot className="mt-0.5 size-4" />
        <SkelText className="w-48 max-w-full" />
      </span>
      {line && <SkelText className="ml-5.5 w-28 max-w-full text-xs" />}
    </Skeleton>
  )
}

/** Change / Disconnect while their row loads: the same shapes, so the row doesn't grow when they arrive. */
export function ActionsSkeleton() {
  return (
    <div aria-hidden="true" className={`flex items-center gap-2 ${skelPulse}`}>
      <SkelField text="w-14" />
      <span className="flex h-11 items-center px-2 sm:h-9">
        <SkelText className="w-20 text-sm" />
      </span>
    </div>
  )
}

export function Connected({ to, line }: { to: string; line?: string }) {
  return (
    <div className="min-w-0">
      <p className="flex items-start gap-1.5 text-sm font-medium text-good">
        <Check className="mt-0.5 size-4 shrink-0" strokeWidth={2} aria-hidden="true" />
        <span className="min-w-0">
          Connected to <Breakable text={to} />
        </span>
      </p>
      {line && (
        <p className="pl-5.5 text-xs text-muted">
          <Breakable text={line} />
        </p>
      )}
    </div>
  )
}
