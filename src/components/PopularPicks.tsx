// A grid of what's popular this week (lib/popular), each poster a one-tap Add: the setup guide's Add a few things,
// and the empty Home. Titles already in the library show a tick.
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { Check, Loader2, Plus, Search } from 'lucide-react'
import type { MediaType } from '../types'
import { similarKey } from '../lib/extras'
import { usePopular } from '../lib/popular'
import { useAddSimilar } from '../lib/addSimilar'
import { focusSearch } from '../lib/focusSearch'
import { Bone, Loading } from './Skeleton'

/** The Search button: focuses the top bar's search box, or opens the search page when there's none on screen. */
export function SearchButton({ className }: { className: string }) {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => focusSearch() || navigate('/search')} className={className}>
      <Search className="size-4" aria-hidden="true" /> Search
    </button>
  )
}

/** `count`: say how many of them are in the library (the guide's "Add 3 or so to get started"). `heading` shows above
 *  the grid only when there's something in it, so an empty list leaves no orphaned title behind. */
export function PopularPicks({
  types,
  limit = 12,
  count = false,
  heading,
}: {
  types: MediaType[]
  limit?: number
  count?: boolean
  heading?: ReactNode
}) {
  const { list, isLoading } = usePopular(types, limit)
  const { add, adding, mine } = useAddSimilar()

  if (isLoading)
    return (
      <Loading label="Loading popular titles">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Bone key={i} className="aspect-[2/3] rounded-lg" />
          ))}
        </div>
      </Loading>
    )
  if (!list.length) return null
  const inLibrary = list.filter((s) => mine.has(similarKey(s))).length

  return (
    <div className="space-y-3">
      {heading}
      {count && (
        <p role="status" className="text-sm text-muted">
          {inLibrary ? (
            <>
              <span className="text-fg tabular-nums">{inLibrary}</span> added{inLibrary >= 3 ? '. That’s plenty to start with.' : '.'}
            </>
          ) : (
            'Add 3 or so to get started.'
          )}
        </p>
      )}
      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
        {list.map((s) => {
          const k = similarKey(s)
          const state = mine.has(k) ? 'added' : adding[k]
          return (
            <li key={k} className="min-w-0">
              <button
                type="button"
                // Stays focusable once added, so the tick (and its label) can still be reached.
                aria-disabled={!!state || undefined}
                onClick={() => !state && void add(s)}
                aria-label={state === 'added' ? `${s.title}, in your library` : `Add ${s.title} to your library`}
                className="group block w-full text-left"
              >
                <span
                  className={clsx(
                    'relative block aspect-[2/3] overflow-hidden rounded-lg border-2 bg-raised transition-[border-color,transform] duration-150 group-active:scale-[0.97]',
                    state === 'added' ? 'border-accent' : 'border-transparent group-hover:border-line',
                  )}
                >
                  <img src={s.posterUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                  <span
                    className={clsx(
                      'absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-full shadow',
                      state === 'added' ? 'bg-accent text-accent-fg' : 'bg-black/60 text-white group-hover:bg-black/80',
                    )}
                  >
                    {state === 'adding' ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : state === 'added' ? (
                      <Check className="size-4" aria-hidden="true" />
                    ) : (
                      <Plus className="size-4" aria-hidden="true" />
                    )}
                  </span>
                </span>
                <span className="mt-1.5 block truncate text-xs font-medium text-fg">{s.title}</span>
                {s.year && <span className="block text-xs text-faint tabular-nums">{s.year}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
