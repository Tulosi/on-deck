// Title page extras: the Trailer button (a dialog with YouTube's privacy-enhanced player, which loads only once it's
// opened) and the "More like this" row, five at a time (titles in your library show their status; the rest have a
// one-tap Add).
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { Check, Loader2, Play, Plus, RefreshCw, X } from 'lucide-react'
import { similarKey, useExtras, type Similar, type Video } from '../lib/extras'
import { fetchTitle, libraryKey, useAddTitle, useItems } from '../lib/library'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { previewPath } from '../lib/preview'
import { statusLabel } from '../lib/statusLabels'
import { plainError } from '../lib/errors'
import { toast } from '../lib/toast'
import { arrowKeys } from '../lib/arrowKeys'
import type { Title } from '../types'

/** Beside the score chips: opens the trailer dialog. Hidden when there's no trailer. */
export function TrailerButton({ title }: { title: Title }) {
  const { data } = useExtras(title)
  const [open, setOpen] = useState(false)
  if (!data?.videos.length) return null
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hit flex items-center gap-1.5 rounded-md border border-line bg-surface/80 px-2 py-1 text-xs text-fg backdrop-blur transition-colors hover:border-fg/40 hover:bg-surface"
      >
        <Play className="size-3.5 fill-current" aria-hidden="true" /> Trailer
      </button>
      {open && <TrailerDialog title={title.title} videos={data.videos} onClose={() => setOpen(false)} />}
    </>
  )
}

/**
 * Short tab names: "Trailer", "Trailer 2", "Teaser". The sources' own names are long and messy ("Official Trailer
 * [Subtitled] | Netflix"); the full name stays as the tab's tooltip and the player's title.
 */
function videoLabels(videos: Video[]): string[] {
  const kind = (v: Video) => (/teaser/i.test(v.name) ? 'Teaser' : /trailer/i.test(v.name) ? 'Trailer' : 'Video')
  const seen = new Map<string, number>()
  return videos.map((v) => {
    const k = kind(v)
    const n = (seen.get(k) ?? 0) + 1
    seen.set(k, n)
    return n > 1 ? `${k} ${n}` : k
  })
}

function TrailerDialog({ title, videos, onClose }: { title: string; videos: Video[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [i, setI] = useState(0)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const d = ref.current
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (d && !d.open) d.showModal()
    const cancel = (e: Event) => {
      e.preventDefault()
      close.current()
    }
    d?.addEventListener('cancel', cancel)
    return () => {
      d?.removeEventListener('cancel', cancel)
      if (d?.open) d.close()
      if (from?.isConnected) from.focus({ preventScroll: true })
    }
  }, [])
  const v = videos[i]
  const labels = videoLabels(videos)
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClick={(e) => e.target === ref.current && onClose()}
      className="pop-in m-auto w-[calc(100%-2rem)] max-w-4xl overscroll-contain rounded-xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/70"
    >
      <div className="space-y-3 p-3 sm:p-4">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="min-w-0 truncate text-base font-semibold">
            {title}
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="hit text-muted hover:text-fg">
            <X className="size-4" />
          </button>
        </div>
        {videos.length > 1 && (
          <div
            role="tablist"
            aria-label="Trailers"
            onKeyDown={(e) =>
              arrowKeys(
                e,
                videos.map((_, j) => j),
                i,
                setI,
              )
            }
            className="no-scrollbar flex gap-1 overflow-x-auto text-xs"
          >
            {videos.map((x, j) => (
              <button
                key={x.key}
                type="button"
                role="tab"
                aria-selected={i === j}
                aria-controls={`${titleId}-player`}
                tabIndex={i === j ? 0 : -1}
                onClick={() => setI(j)}
                title={x.name}
                className={clsx('shrink-0 rounded-md px-2.5 py-1.5', i === j ? 'bg-raised text-fg' : 'text-muted hover:text-fg')}
              >
                {labels[j]}
              </button>
            ))}
          </div>
        )}
        <div
          id={`${titleId}-player`}
          role={videos.length > 1 ? 'tabpanel' : undefined}
          className="aspect-video overflow-hidden rounded-lg bg-black"
        >
          <iframe
            key={v.key}
            // No autoplay: sound starts only when you press play (it would talk over a screen reader otherwise).
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.key)}?rel=0&modestbranding=1`}
            title={`${title}: ${v.name}`}
            allow="encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="size-full"
          />
        </div>
      </div>
    </dialog>
  )
}

const PAGE = 5

/**
 * Under the title page's columns: five similar titles from the title's source, with "Show 5 more" stepping through
 * the rest (then back to the start). Hidden when there are none.
 */
export function MoreLikeThis({ title }: { title: Title }) {
  const { data } = useExtras(title)
  const [page, setPage] = useState(0)
  // A new title starts from its first five.
  useEffect(() => setPage(0), [title.id])
  const all = data?.similar ?? []
  if (!all.length) return null
  const pages = Math.ceil(all.length / PAGE)
  const at = page % pages
  const heading = title.mediaType === 'book' ? 'More in this series and by this author' : 'More like this'
  return (
    <section aria-label={heading} className="mx-auto max-w-6xl space-y-2 px-4 pb-6 md:px-6">
      <div className="flex items-baseline gap-3">
        <h2 className="text-base font-semibold tracking-tight text-fg">{heading}</h2>
        {pages > 1 && (
          <button
            type="button"
            onClick={() => setPage(at + 1)}
            className="hit flex items-center gap-1 text-xs text-faint transition-colors hover:text-fg"
          >
            <RefreshCw className="size-3" aria-hidden="true" />
            {at + 1 < pages ? `Show ${Math.min(PAGE, all.length - (at + 1) * PAGE)} more` : 'Start over'}
          </button>
        )}
      </div>
      <SimilarRow key={at} list={all.slice(at * PAGE, at * PAGE + PAGE)} />
    </section>
  )
}

/**
 * Posters for similar titles: status for titles you have, Add for the rest. They sit dimmed and grey and come into
 * colour on hover or focus. On a phone, where five don't fit, the row scrolls and one poster at a time is in colour: the
 * one at the left edge, moving along to the last as you reach the end.
 */
function SimilarRow({ list }: { list: Similar[] }) {
  const row = useRef<HTMLUListElement>(null)
  const [lit, setLit] = useState<number | null>(null)
  const measure = () => {
    const el = row.current
    if (!el || el.scrollWidth <= el.clientWidth + 1) return setLit(null) // everything fits: hover does it
    // The spot that's in colour slides from the first poster's place to the last one's as the row scrolls, so the
    // last posters (which can't reach the left edge) get their turn too.
    const pad = parseFloat(getComputedStyle(el).paddingLeft)
    const first = el.children[0].getBoundingClientRect().width
    const progress = el.scrollLeft / (el.scrollWidth - el.clientWidth)
    const spot = el.getBoundingClientRect().left + pad + progress * (el.clientWidth - 2 * pad - first)
    let best = 0
    let gap = Infinity
    Array.from(el.children).forEach((c, i) => {
      const d = Math.abs(c.getBoundingClientRect().left - spot)
      if (d < gap) [best, gap] = [i, d]
    })
    setLit(best)
  }
  useEffect(() => {
    measure()
    addEventListener('resize', measure)
    return () => removeEventListener('resize', measure)
  }, [])
  const { allItems } = useItems()
  const addTitle = useAddTitle()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const [adding, setAdding] = useState<Record<string, 'adding' | 'added'>>({})
  const mine = new Map(
    allItems.flatMap((i) => [[i.title.sourceKey, i] as const, [`${i.title.mediaType}:sample:${i.title.id}`, i] as const]),
  )

  const add = async (s: Similar) => {
    const k = similarKey(s)
    setAdding((a) => ({ ...a, [k]: 'adding' }))
    try {
      const n = Number(s.sourceId)
      const row = await fetchTitle(
        s.source === 'tmdb'
          ? { mediaType: s.mediaType, tmdbId: n }
          : s.source === 'igdb'
            ? { mediaType: 'game', igdbId: n }
            : { mediaType: 'book', hardcoverId: n },
      )
      await addTitle(row.id, s.mediaType)
      setAdding((a) => ({ ...a, [k]: 'added' }))
      toast({
        message: `Added “${s.title}” to your library.`,
        key: `similar-${k}`,
        action: {
          label: 'Undo',
          onClick: async () => {
            const { error } = await supabase!.from('user_items').delete().eq('title_id', row.id)
            if (error) return toast({ message: `Couldn’t take “${s.title}” back off. Remove it from its page.` })
            setAdding((a) => {
              const rest = { ...a }
              delete rest[k]
              return rest
            })
            await queryClient.invalidateQueries({ queryKey: libraryKey(user?.id) })
          },
        },
      })
    } catch (err) {
      setAdding((a) => {
        const rest = { ...a }
        delete rest[k]
        return rest
      })
      toast({ message: plainError(err, 'Couldn’t add that. Try again.') })
    }
  }

  return (
    <ul ref={row} onScroll={measure} className="no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
      {list.map((s, i) => {
        const k = similarKey(s)
        const own = mine.get(k)
        const state = adding[k]
        const href = own ? `/title/${own.title.id}` : previewPath(s.mediaType, s.source, s.sourceId)
        return (
          <li key={k} data-lit={lit === i || undefined} className="group/poster relative w-28 flex-none snap-start sm:w-32 lg:w-36">
            <Link to={href} className="group block">
              <div className="aspect-[2/3] overflow-hidden rounded-lg border border-line bg-raised brightness-[.45] grayscale transition-[filter,border-color] duration-200 group-focus-within/poster:brightness-100 group-focus-within/poster:grayscale-0 group-hover/poster:brightness-100 group-hover/poster:grayscale-0 group-hover:border-fg/40 group-data-lit/poster:brightness-100 group-data-lit/poster:grayscale-0">
                <img src={s.posterUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
              </div>
              <p className="mt-1 truncate text-xs text-faint transition-colors duration-200 group-hover:underline group-focus-within/poster:text-fg group-hover/poster:text-fg group-data-lit/poster:text-fg">
                {s.title}
              </p>
              <p className="truncate font-mono text-xs text-faint/70 transition-colors duration-200 group-focus-within/poster:text-muted group-hover/poster:text-muted group-data-lit/poster:text-muted">
                {s.note ?? s.year ?? ''}
              </p>
            </Link>
            {own ? (
              <span className="pointer-events-none absolute top-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate rounded bg-black/75 px-1.5 py-0.5 text-xs text-white opacity-50 transition-opacity group-focus-within/poster:opacity-100 group-hover/poster:opacity-100 group-data-lit/poster:opacity-100">
                {statusLabel(own.progress, own.title.mediaType)}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void add(s)}
                disabled={!!state}
                aria-label={state === 'added' ? `${s.title} added` : `Add ${s.title} to your library`}
                className="hit absolute top-1.5 right-1.5 grid size-9 place-items-center rounded-full bg-black/65 text-white shadow transition-[color,background-color,opacity] opacity-50 group-focus-within/poster:opacity-100 group-hover/poster:opacity-100 group-data-lit/poster:opacity-100 hover:bg-accent hover:text-accent-fg disabled:hover:bg-black/65 disabled:hover:text-white"
              >
                {state === 'adding' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : state === 'added' ? (
                  <Check className="size-4" />
                ) : (
                  <Plus className="size-4" />
                )}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
