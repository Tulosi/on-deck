// Home: while the user setup guide is started but not finished or dismissed, a small card to pick it back up.
import { Link } from 'react-router-dom'
import { unfinished, useOnboarding, useSaveOnboarding } from '../lib/onboarding'

export function FinishSetupCard() {
  const { data } = useOnboarding()
  const save = useSaveOnboarding()
  if (!data?.available || !unfinished(data.data)) return null
  return (
    <div className="flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm text-fg">Finish setting up On Deck</p>
        <p className="text-xs text-muted">A couple of quick choices, each one skippable.</p>
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => void save({ dismissedAt: new Date().toISOString() }).catch(() => undefined)}
          className="hit h-9 rounded-md px-3 text-sm text-muted hover:text-fg"
        >
          Dismiss
        </button>
        <Link
          to="/welcome"
          className="flex h-9 items-center rounded-md bg-accent px-3 text-sm font-medium text-accent-fg hover:brightness-95"
        >
          Continue
        </Link>
      </div>
    </div>
  )
}
