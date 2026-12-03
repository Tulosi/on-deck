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
 * "Check now" to check everything again straight away (checks otherwise run at most once an hour). The services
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
  return (
    // Only the services are the link (to Settings → Status); the space beside them and "Updated …" aren't.
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
      <Link
        to="/settings#status"
        className="hit inline-flex flex-wrap items-center gap-x-4 gap-y-1 rounded-sm hover:text-fg"
        aria-label={`Linked: ${services.join(', ')}. Open status`}
      >
        {services.map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-good" aria-hidden="true" />
            {s}
          </span>
        ))}
      </Link>
      <span className="ml-auto inline-flex items-center gap-3">
        {checkNow.busy ? <span aria-live="polite">Checking…</span> : last && <span>Updated {ago(last)}</span>}
        <button
          type="button"
          onClick={() => void checkNow.run()}
          disabled={checkNow.busy}
          className="hit text-accent-ink hover:underline disabled:pointer-events-none disabled:opacity-50"
        >
          Check now
        </button>
      </span>
    </div>
  )
}
