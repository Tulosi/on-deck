// Title page extras: the Trailer button (a dialog with YouTube's privacy-enhanced player, which loads only once it's
// opened) and the "More like this" row, behind a button (titles in your library show their status; the rest have a
// one-tap Add).
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { Check, ChevronLeft, ChevronRight, Loader2, Play, Plus, Sparkles, X } from 'lucide-react'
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

/**
 * Under the title page's columns: similar titles, from the title's source, behind a quiet button so the page
 * stays calm until you ask. Hidden when there are none.
 */
export function MoreLikeThis({ title }: { title: Title }) {
  const { data } = useExtras(title)
  const [open, setOpen] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const moved = useRef(false)
  useEffect(() => {
    if (!moved.current) return
    ;(open ? headingRef : buttonRef).current?.focus({ preventScroll: true })
  }, [open])
  // A new title starts folded again.
  useEffect(() => {
    moved.current = false
    setOpen(false)
  }, [title.id])
  if (!data?.similar.length) return null
  const book = title.mediaType === 'book'
  const heading = book ? 'More in this series and by this author' : 'More like this'
  const toggle = (next: boolean) => {
    moved.current = true
    setOpen(next)
  }
  return (
    <section aria-label={heading} className="mx-auto max-w-6xl space-y-2 px-4 pb-6 md:px-6">
      {open ? (
        <>
          <div className="flex items-baseline gap-3">
            <h2 ref={headingRef} tabIndex={-1} className="text-base font-semibold tracking-tight text-fg outline-none">
              {heading}
            </h2>
            <button type="button" onClick={() => toggle(false)} className="hit text-xs text-muted hover:text-fg">
              Hide
            </button>
          </div>
          <SimilarRow list={data.similar} edge="-mx-4 px-4 md:-mx-6 md:px-6" />
        </>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          onClick={() => toggle(true)}
          className="flex h-9 items-center gap-2 rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-fg/40 hover:text-fg"
        >
          <Sparkles className="size-4" aria-hidden="true" />
          {book ? 'Show more in this series and by this author' : 'Suggest similar titles'}
        </button>
      )}
    </section>
  )
}

/** A scrolling row of posters: status for titles you have, Add for the rest. */
function SimilarRow({ list, edge }: { list: Similar[]; edge: string }) {
  const row = useRef<HTMLUListElement>(null)
  const [ends, setEnds] = useState({ start: true, end: false })
  const measure = () => {
    const el = row.current
    if (el) setEnds({ start: el.scrollLeft < 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 })
  }
  useEffect(measure, [list.length])
  /** Mouse users without a trackpad: a page of posters at a time. */
  const page = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.8, behavior: 'smooth' })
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

  const arrow = (dir: 1 | -1) => (
    <button
      type="button"
      aria-label={dir === 1 ? 'More' : 'Back'}
      onClick={() => page(dir)}
      disabled={dir === 1 ? ends.end : ends.start}
      className="absolute top-[calc(50%-1.75rem)] z-10 hidden size-9 place-items-center rounded-full border border-line bg-surface/95 text-fg shadow-md hover:border-fg/40 disabled:hidden pointer-fine:grid"
      style={{ [dir === 1 ? 'right' : 'left']: '-0.5rem' }}
    >
      {dir === 1 ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
    </button>
  )
  return (
    <div className="relative">
      {arrow(-1)}
      {arrow(1)}
      <ul ref={row} onScroll={measure} className={clsx('no-scrollbar flex snap-x gap-3 overflow-x-auto pb-1', edge)}>
        {list.map((s) => {
          const k = similarKey(s)
          const own = mine.get(k)
          const state = adding[k]
          const href = own ? `/title/${own.title.id}` : previewPath(s.mediaType, s.source, s.sourceId)
          return (
            <li key={k} className="relative w-28 flex-none snap-start sm:w-32">
              <Link to={href} className="group block">
                <div className="aspect-[2/3] overflow-hidden rounded-lg border border-line bg-raised transition group-hover:border-fg/40">
                  <img src={s.posterUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                </div>
                <p className="mt-1 truncate text-xs text-fg group-hover:underline">{s.title}</p>
                <p className="truncate font-mono text-xs text-muted">{s.note ?? s.year ?? ''}</p>
              </Link>
              {own ? (
                <span className="pointer-events-none absolute top-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate rounded bg-black/75 px-1.5 py-0.5 text-xs text-white">
                  {statusLabel(own.progress, own.title.mediaType)}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void add(s)}
                  disabled={!!state}
                  aria-label={state === 'added' ? `${s.title} added` : `Add ${s.title} to your library`}
                  className="hit absolute top-1.5 right-1.5 grid size-9 place-items-center rounded-full bg-black/65 text-white shadow transition-colors hover:bg-accent hover:text-accent-fg disabled:hover:bg-black/65 disabled:hover:text-white"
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
    </div>
  )
}
