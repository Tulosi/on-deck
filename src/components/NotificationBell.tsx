import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Bell, CalendarClock, CalendarDays, CalendarPlus, ChevronLeft, PercentCircle, PlayCircle, RotateCcw, Tag, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  inBell,
  useClearedNotifications,
  useClearNotifications,
  useMarkRead,
  useInbox,
  useRestoreNotification,
  type Notification,
} from '../lib/notifications'
import { toast } from '../lib/toast'

const ICON: Record<string, LucideIcon> = {
  release_day: CalendarDays,
  week_before: CalendarClock,
  date_changed: CalendarClock,
  announced: CalendarPlus,
  available: PlayCircle,
  price_low: Tag,
  price_deal: PercentCircle,
}

function ago(iso: string): string {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days} d ago`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function Row({ n, onOpen, action }: { n: Notification; onOpen: () => void; action: ReactNode }) {
  const Icon = ICON[n.kind] ?? Bell
  const body = (
    <>
      <Icon className={clsx('mt-0.5 size-4 shrink-0', n.readAt ? 'text-faint' : 'text-accent-ink')} />
      <span className="min-w-0 flex-1">
        <span className={clsx('block text-sm', n.readAt ? 'text-muted' : 'text-fg')}>{n.message}</span>
        <span className="mt-0.5 block text-xs text-faint">{ago(n.createdAt)}</span>
      </span>
      {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent-ink" aria-label="Unread" />}
    </>
  )
  const cls = 'flex min-w-0 flex-1 items-start gap-3 py-3 pl-4 text-left'
  return (
    // The notice opens its title; the button beside it clears it (or, in Cleared, puts it back).
    <li className="flex items-start hover:bg-raised/60">
      {n.titleId ? (
        <Link to={`/title/${n.titleId}`} onClick={onOpen} className={cls}>
          {body}
        </Link>
      ) : (
        <button type="button" onClick={onOpen} className={cls}>
          {body}
        </button>
      )}
      {action}
    </li>
  )
}

const sideClass = 'hit mx-2 mt-2.5 grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-raised hover:text-fg'
const linkClass = 'hit text-xs text-muted hover:text-fg'
/** Cleared shows this many at first, and this many more each time you ask. */
const PAGE = 10

/** Top-bar bell: unread count + inbox of release, availability and price alerts, and what you've cleared. */
export function NotificationBell() {
  const { data = [] } = useInbox()
  const now = Date.now()
  const list = data.filter((n) => inBell(n, now))
  const markRead = useMarkRead()
  const clearing = useClearNotifications()
  const restore = useRestoreNotification()
  // Cleared notices are hidden, not deleted (the daily job reads them to alert about each thing once), so Undo
  // just brings them back.
  const clear = (ids: string[]) => {
    if (!ids.length) return
    clearing.mutate({ ids })
    toast({
      message: ids.length === 1 ? 'Notification cleared' : `${ids.length} notifications cleared`,
      key: 'notifications-cleared',
      action: { label: 'Undo', onClick: () => clearing.mutate({ ids, restore: true }) },
    })
  }
  const [open, setOpen] = useState(false)
  // The bell's two lists: the inbox, or what's been cleared (10 at a time, "Show 10 more" for the next 10).
  const [showCleared, setShowCleared] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const cleared = useClearedNotifications(limit, open && showCleared)
  const wrapper = useRef<HTMLDivElement>(null)
  const unread = list.filter((n) => !n.readAt).length

  // Closing it starts over at the inbox.
  useEffect(() => {
    if (open) return
    setShowCleared(false)
    setLimit(PAGE)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const opened = (n: Notification) => {
    if (!n.readAt) markRead.mutate([n.id])
    setOpen(false)
  }

  return (
    <div ref={wrapper} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        className="relative grid size-9 place-items-center rounded-md text-muted hover:bg-raised hover:text-fg"
      >
        <Bell className="size-[18px]" />
        {unread > 0 && (
          <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-accent px-1 font-mono text-[10px] leading-4 font-semibold text-accent-fg">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="pop-in origin-top-right absolute right-0 top-11 z-40 max-sm:origin-top w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-line bg-surface shadow-2xl shadow-black/40 max-sm:fixed max-sm:inset-x-3 max-sm:top-14 max-sm:w-auto">
          {showCleared ? (
            <>
              <div className="flex items-center gap-2 border-b border-line px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => setShowCleared(false)}
                  aria-label="Back to notifications"
                  className="grid size-8 place-items-center rounded-md text-muted hover:bg-raised hover:text-fg"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <p className="text-sm font-semibold text-fg">Cleared</p>
              </div>
              {cleared.isPending ? (
                <p className="px-4 py-6 text-sm text-muted">Loading…</p>
              ) : cleared.isError ? (
                <p className="px-4 py-6 text-sm text-muted">Couldn’t load cleared notifications. Close the bell and try again.</p>
              ) : !cleared.data.list.length ? (
                <p className="px-4 py-6 text-sm text-muted">Nothing cleared yet. Read notifications also land here after 30 days.</p>
              ) : (
                <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto overscroll-contain">
                  {cleared.data.list.map((n) => (
                    <Row
                      key={n.id}
                      n={n}
                      onOpen={() => opened(n)}
                      action={
                        <button
                          type="button"
                          onClick={() => restore.mutate(n)}
                          aria-label={`Put back “${n.message}”`}
                          title="Put back"
                          className={sideClass}
                        >
                          <RotateCcw className="size-3.5" />
                        </button>
                      }
                    />
                  ))}
                  {cleared.data.more && (
                    <li className="px-4 py-2.5">
                      <button type="button" onClick={() => setLimit((l) => l + PAGE)} disabled={cleared.isFetching} className={linkClass}>
                        {cleared.isFetching ? 'Loading…' : `Show ${PAGE} more`}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                <p className="text-sm font-semibold text-fg">Notifications</p>
                <div className="flex items-center gap-4">
                  {unread > 0 && (
                    <button type="button" onClick={() => markRead.mutate(undefined)} className={linkClass}>
                      Mark all read
                    </button>
                  )}
                  {list.length > 0 && (
                    <button type="button" onClick={() => clear(list.map((n) => n.id))} className={linkClass}>
                      Clear all
                    </button>
                  )}
                </div>
              </div>
              {list.length === 0 ? (
                <p className="px-4 py-6 text-sm text-muted">
                  All clear. You’ll hear here when something in your library comes out, gets a date, lands on your services, or a game you
                  want goes on a big sale.
                </p>
              ) : (
                <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto overscroll-contain">
                  {list.map((n) => (
                    <Row
                      key={n.id}
                      n={n}
                      onOpen={() => opened(n)}
                      action={
                        <button
                          type="button"
                          onClick={() => clear([n.id])}
                          aria-label={`Clear “${n.message}”`}
                          title="Clear"
                          className={sideClass}
                        >
                          <X className="size-3.5" />
                        </button>
                      }
                    />
                  ))}
                </ul>
              )}
              <div className="border-t border-line px-4 py-2.5">
                <button type="button" onClick={() => setShowCleared(true)} className={linkClass}>
                  Show cleared
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
