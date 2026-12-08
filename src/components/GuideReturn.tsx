// The way back to the setup guide from a page it opened (Bring your library): the page gets ?from=welcome, shows
// "Back to setup", and an import done there is counted on the guide's row for that source.
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useSaveOnboarding, useOnboarding } from '../lib/onboarding'

export const GUIDE = '/welcome'

/** Whether this page was opened from the setup guide. */
export function useFromGuide(): boolean {
  const { search } = useLocation()
  return new URLSearchParams(search).get('from') === 'welcome'
}

/** A link that keeps the guide's way back on it, when the current page is the guide (or was opened from it). */
export function guideLink(to: string, fromGuide: boolean): string {
  return fromGuide ? `${to}${to.includes('?') ? '&' : '?'}from=welcome` : to
}

/** Adds (or, for an undo, takes away) titles from a source's count on the guide. Does nothing outside the guide. */
export function useCountForGuide() {
  const fromGuide = useFromGuide()
  const { data } = useOnboarding()
  const save = useSaveOnboarding()
  return (source: string, delta: number) => {
    if (!fromGuide || !data?.available || !delta) return
    const imported = { ...data.data?.imported }
    imported[source] = Math.max(0, (imported[source] ?? 0) + delta)
    void save({ imported }).catch(() => undefined)
  }
}

export function BackToGuide() {
  return (
    <Link
      to={GUIDE}
      className="hit flex h-11 items-center gap-1.5 rounded-md border border-line px-3 text-sm text-fg transition-[border-color,transform] duration-150 hover:border-accent active:scale-[0.97] sm:h-8 sm:text-xs"
    >
      <ArrowLeft className="size-3.5" aria-hidden="true" /> Back to setup
    </Link>
  )
}
