// Home: while the user setup guide is started but not finished or dismissed, a small card to pick it back up.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { unfinished, useOnboarding, useSaveOnboarding } from '../lib/onboarding'

export function FinishSetupCard() {
  const { data } = useOnboarding()
  const save = useSaveOnboarding()
  // Dismiss fades the card out first, then saves (and it goes); a failed save brings it back.
  const [leaving, setLeaving] = useState(false)
  if (!data?.available || !unfinished(data.data)) return null
  const dismiss = () => {
    setLeaving(true)
    setTimeout(() => void save({ dismissedAt: new Date().toISOString() }).catch(() => setLeaving(false)), 150)
  }
  return (
    <div
      className={clsx(
        'flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none',
        leaving && 'scale-[0.98] opacity-0',
      )}
    >
      <div className="min-w-0">
        <p className="text-sm text-fg">Finish setting up On Deck</p>
        <p className="text-xs text-muted">A couple of quick choices, each one skippable.</p>
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={dismiss}
          disabled={leaving}
          className="hit h-11 rounded-md px-3 text-sm text-muted transition-[color,transform] duration-150 hover:text-fg active:scale-[0.97] sm:h-9"
        >
          Dismiss
        </button>
        <Link
          to="/welcome"
          className="flex h-11 items-center rounded-md bg-accent px-3 text-sm font-medium text-accent-fg transition-[filter,transform] duration-150 hover:brightness-95 active:scale-[0.97] sm:h-9"
        >
          Continue
        </Link>
      </div>
    </div>
  )
}
