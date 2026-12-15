import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { Tag, TagX } from 'lucide-react'
import { useChipModeControl } from '../lib/chips'
import { withTypes } from '../lib/filters'
import { useFilters } from '../lib/useFilters'
import { TypesFilter } from './TypeFilter'
import { PickButton } from './PickForMe'
import type { MediaType } from '../types'
import { FiltersButton } from './ToolbarFilters'
import { SortButton, ArrangeSelects } from './ToolbarSort'

// ─── Poster details button ──────────────────────────────────────────────────

/**
 * One on/off button for the chips on posters (scores, Plex, prices, dates). Off hides them, but on a computer
 * they still appear while you hover a poster, so there the off state reads "Hover only". A saved "on hover"
 * setting from the old three-way switch counts as off.
 */
function LabelsButton() {
  const [mode, setMode] = useChipModeControl()
  const on = mode === 'show'
  return (
    <button
      type="button"
      aria-pressed={on}
      title={on ? 'Show poster details only on hover (scores, prices, dates)' : 'Always show poster details (scores, prices, dates)'}
      onClick={() => setMode(on ? 'hide' : 'show')}
      className={clsx(
        // Phones: the same outline button as the type menu and Pick beside it.
        // Phones: just the icon (the row also holds Sort); its name stays for screen readers and voice control.
        'hit flex size-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-line text-xs transition-colors sm:h-7 sm:w-auto sm:rounded-md sm:px-2',
        on ? 'text-fg sm:bg-raised' : 'text-muted hover:text-fg',
      )}
    >
      {on ? <Tag className="size-3.5" aria-hidden="true" /> : <TagX className="size-3.5" aria-hidden="true" />}
      {/* Its name is the words it shows (no separate label), so voice control users can say what they see. */}
      {/* Says what the chips on posters do now: always there, only on hover, or off (touch screens can't hover). */}
      {/* Up to wide screens, where the Library's toolbar row is tight (the shading still shows on or off). Phones:
          hidden from view, kept as the button's name. */}
      <span className="sr-only sm:not-sr-only xl:hidden">Poster info</span>
      <span className="hidden xl:inline">
        <span className="text-muted">Poster details:</span>{' '}
        {on ? (
          'Always'
        ) : (
          <>
            <span className="[@media(hover:hover)]:hidden">Off</span>
            <span className="hidden [@media(hover:hover)]:inline">On hover</span>
          </>
        )}
      </span>
    </button>
  )
}

// ─── Type pills (Layer 1) ──────────────────────────────────────────────────
// ─── Toolbar ───────────────────────────────────────────────────────────────

/**
 * The row under the search bar on browsing pages.
 * Library: type chips (any mix) · Filters · Sort · Group · labels switch (phones: Filters · Sort button · labels icon). Home: type pills · labels switch.
 */
export function Toolbar() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [f, set] = useFilters()
  const isLibrary = pathname === '/library'
  const [params] = useSearchParams()

  // Elsewhere only ?type= changes; anything else in the address (the Logbook's ?tab=) stays.
  const setTypes = (ts: MediaType[]) => {
    if (isLibrary) return set(withTypes(f, ts))
    const p = new URLSearchParams(params)
    p.delete('type')
    if (ts.length) p.set('type', ts.join(','))
    const search = p.toString()
    navigate({ pathname, search: search ? `?${search}` : '' })
  }

  return (
    <div className="vt-chrome-toolbar sticky top-14 z-10 flex h-12 items-center gap-3 border-b sm:h-11 border-line bg-bg/85 px-4 backdrop-blur md:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {/* Any mix of types: "Games", or "Games and movies". */}
        <TypesFilter value={f.types} onChange={setTypes} />
        {isLibrary && (
          <>
            <FiltersButton f={f} set={set} />
            <SortButton f={f} set={set} />
            <ArrangeSelects f={f} set={set} />
          </>
        )}
      </div>
      {pathname === '/' && <PickButton />}
      <LabelsButton />
    </div>
  )
}

/** Library URL for a type (used by the sidebar shortcuts). */
export const libraryHref = (type: MediaType | null) => `/library${type ? `?type=${type}` : ''}`
