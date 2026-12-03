import { RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useJellyfinStatus, usePlexStatus, useProfile } from '../lib/integrations'
import { productLabel } from '../lib/jfName'
import { useCheckNow } from '../lib/backgroundChecks'
import { lastRun } from '../lib/checkTimes'

/** "just now", "12 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string): string {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const h = Math.round(mins / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}

/**
 * One quiet line at the top of Home: which of your services are linked, when they were last checked, and
 * a refresh button ("Check now") to check everything again straight away (checks otherwise run at most once an hour). The services
 * link to Settings → Status for detail. Hidden until something is linked.
 */
export function SyncLine() {
  const { user } = useAuth()
  const profile = useProfile()
  const plex = usePlexStatus()
  const jellyfin = useJellyfinStatus()
  const checkNow = useCheckNow()
  if (!user || !profile.data) return null
  const services = [
    plex.data?.linked && 'Plex',
    jellyfin.data?.linked && productLabel(jellyfin.data.product),
    profile.data.seerr_url && 'Seerr',
    profile.data.steam_id && 'Steam',
    profile.data.gog_username && 'GOG',
  ].filter(Boolean) as string[]
  if (services.length === 0) return null
  // The daily server run, or your last "Check now" on this device, whichever is later.
  const manual = lastRun(user.id, 'manual')
  const daily = profile.data.daily_checked_at ? Date.parse(profile.data.daily_checked_at) : 0
  const last = Math.max(manual, daily) ? new Date(Math.max(manual, daily)).toISOString() : null
  const short = last ? ago(last).replace(' min ago', 'm').replace(' h ago', 'h').replace(' days ago', 'd') : null
  return (
    // One row. Only the services are the link (to Settings → Status); the space beside them and the time aren't.
    // Phones: the time shortens to "2h" (screen readers still hear "Updated 2 h ago"); many services wrap on the left.
    <div className="flex items-center gap-3 text-xs text-muted sm:gap-4">
      <Link
        to="/settings#status"
        className="hit inline-flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm hover:text-fg sm:gap-x-4"
        aria-label={`Linked: ${services.join(', ')}. Open status`}
      >
        {services.map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-good" aria-hidden="true" />
            {s}
          </span>
        ))}
      </Link>
      <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-faint sm:gap-1.5 sm:text-muted">
        {checkNow.busy ? (
          <span aria-live="polite">Checking…</span>
        ) : (
          last && (
            <>
              <span className="sm:hidden" aria-hidden="true">
                {short}
              </span>
              <span className="sr-only sm:not-sr-only">Updated {ago(last)}</span>
            </>
          )
        )}
        {/* Beside the time, the icon alone reads as "check again"; its name is for screen readers. */}
        <button
          type="button"
          onClick={() => void checkNow.run()}
          disabled={checkNow.busy}
          aria-label="Check now"
          className="hit -m-0.5 rounded-sm p-0.5 hover:text-fg disabled:pointer-events-none"
        >
          <RefreshCw className={`size-3.5${checkNow.busy ? ' motion-safe:animate-spin' : ''}`} aria-hidden="true" />
        </button>
      </span>
    </div>
  )
}
