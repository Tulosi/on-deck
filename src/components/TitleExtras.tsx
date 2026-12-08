// Title page extras: the Trailer button (a dialog with YouTube's privacy-enhanced player, which loads only once it's
// opened) and the "More like this" list, four at a time with arrows (titles in your library show their status; the
// rest have a one-tap Add).
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { Check, ChevronLeft, ChevronRight, Loader2, Play, Plus, X } from 'lucide-react'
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

// Three sets of four: every set is full (when there are 12), so the page doesn't change height on the last one.
const PAGE = 4
const SETS = 3

/**
 * In the title page's side column, with the other reference sections: four similar titles from the title's source, as
 * a short list. Arrows step through three sets of four, round in a circle; the list slides in from the side you
 * went. Hidden when there are none.
 */
export function MoreLikeThis({ title }: { title: Title }) {
  const { data } = useExtras(title)
  const [page, setPage] = useState(0)
  const [dir, setDir] = useState<'next' | 'prev' | null>(null)
  // A new title starts from its first four, without a slide.
  useEffect(() => {
    setPage(0)
    setDir(null)
  }, [title.id])
  const all = (data?.similar ?? []).slice(0, PAGE * SETS)
  if (!all.length) return null
  const pages = Math.ceil(all.length / PAGE)
  const at = ((page % pages) + pages) % pages
  const step = (d: 'next' | 'prev') => {
    setDir(d)
    setPage(at + (d === 'next' ? 1 : -1))
  }
  const heading = title.mediaType === 'book' ? 'More in this series and by this author' : 'More like this'
  const arrow =
    'hit flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-fg active:scale-95'
  return (
    <section aria-label={heading} className="space-y-3 overflow-x-clip">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight text-fg">{heading}</h2>
        {pages > 1 && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button type="button" onClick={() => step('prev')} aria-label={`Previous ${PAGE}`} className={arrow}>
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <span className="sr-only" aria-live="polite">
              {at + 1} of {pages}
            </span>
            <button type="button" onClick={() => step('next')} aria-label={`Next ${PAGE}`} className={arrow}>
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <div key={at} className={dir === 'next' ? 'slide-in-next' : dir === 'prev' ? 'slide-in-prev' : undefined}>
        <SimilarList list={all.slice(at * PAGE, at * PAGE + PAGE)} />
      </div>
    </section>
  )
}

/** Similar titles as rows: a small poster, the title and year (or its status, if it's yours), and Add for the rest. */
function SimilarList({ list }: { list: Similar[] }) {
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
    <ul className="-my-1">
      {list.map((s) => {
        const k = similarKey(s)
        const own = mine.get(k)
        const state = adding[k]
        const href = own ? `/title/${own.title.id}` : previewPath(s.mediaType, s.source, s.sourceId)
        const meta = s.note ?? s.year
        return (
          <li key={k} className="flex items-center gap-3 py-1">
            <Link to={href} className="group flex min-w-0 flex-1 items-center gap-3">
              <div className="aspect-[2/3] w-10 flex-none overflow-hidden rounded border border-line bg-raised transition-colors group-hover:border-fg/40">
                <img src={s.posterUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm text-fg group-hover:underline">{s.title}</p>
                <p className="truncate text-xs text-muted">
                  {own ? (
                    <>
                      {statusLabel(own.progress, own.title.mediaType)}
                      {meta ? <span className="text-faint"> · {meta}</span> : null}
                    </>
                  ) : (
                    meta
                  )}
                </p>
              </div>
            </Link>
            {!own && (
              <button
                type="button"
                onClick={() => void add(s)}
                disabled={!!state}
                aria-label={state === 'added' ? `${s.title} added` : `Add ${s.title} to your library`}
                className="hit grid size-8 flex-none place-items-center rounded-md text-muted transition-colors hover:bg-raised hover:text-fg disabled:hover:bg-transparent"
              >
                {state === 'adding' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : state === 'added' ? (
                  <Check className="size-4 text-good" />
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
