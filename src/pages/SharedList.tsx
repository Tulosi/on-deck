import { useMemo, useState } from 'react'
import { usePageTitle } from '../lib/usePageTitle'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { BookOpen, Film, Gamepad2, Heart, Star, ThumbsDown, ThumbsUp, Tv, type LucideIcon } from 'lucide-react'
import { Wordmark } from '../components/Logo'
import { supabase } from '../lib/supabase'
import { applyFilters, groupItems, parseFilters, sortItems, typesLabel, type Filters } from '../lib/filters'
import { sectionsFor, type Section } from '../lib/sections'
import { describeView } from '../lib/sharedView'
import { SectionBlock } from '../components/SectionBlock'
import { statusLabel } from '../lib/statusLabels'
import type { MediaType, Progress, UserItem } from '../types'
import { Bone, BoneText, Loading } from '../components/Skeleton'
import { useNoIndex } from '../lib/useNoIndex'

interface SharedRow {
  media_type: MediaType
  title: string
  year: number | null
  cover_url: string | null
  genres: string[]
  ratings: Record<string, unknown>
  progress: Progress
  verdict: 'liked' | 'disliked' | null
  favourite: boolean
  owned: boolean
  release_date: string | null
  byline: string | null
  /** Date added (a day), for the view's sort and filters. */
  added_at: string | null
  /** Only on links whose view uses priority. */
  priority: 'high' | 'medium' | 'low' | null
  /** The few details release logic needs (status, date precision). */
  details: Record<string, unknown> | null
}

interface ShareInfo {
  media_type: MediaType | null
  collection_name: string | null
  collection_description: string | null
  /** The filters, group and sort this link was made from (a query string). */
  view: string | null
  /** Past its expiry: nothing else is given away. */
  expired: boolean
}

const typeIcon: Record<MediaType, LucideIcon> = { movie: Film, tv: Tv, game: Gamepad2, book: BookOpen }
const TYPE_NAME: Record<MediaType, string> = { movie: 'Movies', tv: 'TV shows', game: 'Games', book: 'Books' }
// Section order. Headings use the app's status words: the type's own when one type is showing.
const SECTIONS: Progress[] = ['in_progress', 'caught_up', 'stalled', 'wanted', 'completed']
const grid = 'grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-4 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]'

function score(r: SharedRow): string | null {
  const x = r.ratings ?? {}
  if (typeof x.steam === 'number') return `Steam ${x.steam}%`
  if (typeof x.imdb === 'string' && x.imdb) return `IMDb ${x.imdb}`
  if (typeof x.hardcover === 'number') return `★ ${x.hardcover.toFixed(1)}`
  return null
}

function Card({ r }: { r: SharedRow }) {
  const Icon = typeIcon[r.media_type]
  const s = score(r)
  return (
    <div>
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg border border-line bg-raised">
        {r.cover_url ? (
          <img src={r.cover_url} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <div className="flex size-full flex-col justify-end p-2 text-sm text-muted">
            <Icon className="mb-auto size-4 text-faint" />
            {r.title}
          </div>
        )}
        <div className="absolute top-1.5 left-1.5 flex flex-col gap-1">
          {r.favourite && (
            <span className="grid size-6 place-items-center rounded bg-accent text-accent-fg" title="Favourite">
              <Star className="size-3.5" />
            </span>
          )}
          {r.verdict === 'liked' && (
            <span className="grid size-6 place-items-center rounded bg-bg/80 text-good" title="Liked">
              <ThumbsUp className="size-3.5" />
            </span>
          )}
          {r.verdict === 'disliked' && (
            <span className="grid size-6 place-items-center rounded bg-bg/80 text-bad" title="Didn’t like">
              <ThumbsDown className="size-3.5" />
            </span>
          )}
        </div>
        {s && <span className="absolute top-1.5 right-1.5 rounded bg-bg/80 px-1.5 py-0.5 font-mono text-[11px] text-fg">{s}</span>}
      </div>
      <p className="mt-2 truncate text-sm font-medium text-fg">{r.title}</p>
      <p className="flex gap-2 truncate text-xs text-muted">
        {r.year != null && <span className="font-mono">{r.year}</span>}
        {r.byline && <span className="truncate">{r.byline}</span>}
      </p>
    </div>
  )
}

/** A shared row as the Library's own item shape, so the view's filters, sort and sections run the same code. */
function toItem(r: SharedRow, i: number): UserItem {
  const x = (r.ratings ?? {}) as Record<string, unknown>
  const score =
    typeof x.steam === 'number'
      ? { label: 'Steam', value: String(x.steam) }
      : typeof x.hardcover === 'number'
        ? { label: 'Hardcover', value: x.hardcover.toFixed(1) }
        : undefined
  return {
    id: String(i),
    owned: r.owned,
    progress: r.progress,
    verdict: r.verdict ?? undefined,
    favourite: r.favourite,
    priority: r.priority ?? undefined,
    addedAt: r.added_at ?? undefined,
    title: {
      id: String(i),
      mediaType: r.media_type,
      title: r.title,
      year: r.year ?? undefined,
      coverUrl: r.cover_url ?? undefined,
      genres: r.genres ?? [],
      byline: r.byline ?? undefined,
      releaseDate: r.release_date ?? undefined,
      details: r.details ?? undefined,
      ratings: typeof x.imdb === 'string' ? { imdb: x.imdb } : undefined,
      score,
    },
  }
}

/** A view link's sections (one per group, or per band of the sort), each folding like the Library's. */
function ViewSections({ sections, rowOf }: { sections: Section[]; rowOf: Map<string, SharedRow> }) {
  const [folded, setFolded] = useState<Set<string>>(new Set())
  if (!sections.some((s) => s.items.length)) return <p className="py-16 text-center text-sm text-muted">Nothing here yet.</p>
  return (
    <div className="space-y-10">
      {sections.map((sec) => (
        <SectionBlock
          key={sec.key}
          label={sec.label || undefined}
          hint={sec.hint}
          count={sec.items.length}
          folded={folded.has(sec.key)}
          onToggle={() =>
            setFolded((cur) => {
              const next = new Set(cur)
              if (!next.delete(sec.key)) next.add(sec.key)
              return next
            })
          }
          top="top-0"
        >
          <div className={grid}>
            {sec.items.map((it) => (
              <Card key={it.id} r={rowOf.get(it.id)!} />
            ))}
          </div>
        </SectionBlock>
      ))}
    </div>
  )
}

/** Public, read-only view of someone's shared list (/s/:token). Lives outside the app shell; no sign-in. */
export function SharedList() {
  const { token = '' } = useParams()
  const [type, setType] = useState<MediaType | null>(null)
  usePageTitle('Shared list')
  useNoIndex()

  const q = useQuery({
    queryKey: ['shared', token],
    enabled: !!supabase && !!token,
    queryFn: async () => {
      const [info, list] = await Promise.all([
        supabase!.rpc('get_share_info', { share_token: token }),
        supabase!.rpc('get_shared_list', { share_token: token }),
      ])
      if (info.error) throw info.error
      if (list.error) throw list.error
      return { info: ((info.data ?? []) as ShareInfo[])[0] ?? null, rows: (list.data ?? []) as SharedRow[] }
    },
  })

  const info = q.data?.info
  const rows = useMemo(() => q.data?.rows ?? [], [q.data?.rows])
  // A link made from a Library view carries its filters, group and sort; they run on the shared rows here.
  const view = useMemo(() => {
    if (!info?.view) return null
    const f: Filters = parseFilters(new URLSearchParams(info.view))
    const items = rows.map(toItem)
    const rowOf = new Map(items.map((it, i) => [it.id, rows[i]]))
    const results = sortItems(applyFilters(items, f), f.sort, f.sortRev)
    const sections: Section[] =
      f.group === 'none'
        ? sectionsFor(results, f.sort, f.type)
        : groupItems(results, f.group, f.type, f.groupRev).map(({ key, label, items }) => ({ key, label, items }))
    return { f, sections, rowOf, count: results.length }
  }, [info?.view, rows])
  const isCollection = !!info?.collection_name
  const heading = info
    ? (info.collection_name ?? (view ? (typesLabel(view.f.types) ?? 'Library') : info.media_type ? TYPE_NAME[info.media_type] : 'Library'))
    : ''
  const types = [...new Set(rows.map((r) => r.media_type))]
  const visible = type ? rows.filter((r) => r.media_type === type) : rows

  return (
    <div className="min-h-dvh bg-bg">
      <div className="mx-auto max-w-6xl px-4 py-6 md:px-6">
        <div className="flex items-center justify-between gap-3">
          <Link to="/" aria-label="On Deck">
            <Wordmark />
          </Link>
          <span className="text-xs font-medium text-muted">Shared list, read-only</span>
        </div>

        {q.isLoading ? (
          // The list's heading and a row of covers, where each will be.
          <Loading label="Loading this list">
            <div className="mt-8 mb-6">
              <BoneText size="xl" w="w-56" />
              <BoneText w="w-72 max-w-full" className="mt-1" />
            </div>
            <div className={grid}>
              {Array.from({ length: 8 }, (_, i) => (
                <Bone key={i} className="aspect-[2/3] rounded-lg" />
              ))}
            </div>
          </Loading>
        ) : q.error ? (
          <p className="mt-24 text-center text-sm text-bad">Couldn’t load this list. Please try again later.</p>
        ) : info?.expired ? (
          <div className="mx-auto mt-24 max-w-sm text-center">
            <p className="text-fg">This link has expired.</p>
            <p className="mt-1 text-sm text-muted">Ask the person who shared it for a new one.</p>
          </div>
        ) : !info ? (
          <div className="mx-auto mt-24 max-w-sm text-center">
            <p className="text-fg">This link doesn’t work.</p>
            <p className="mt-1 text-sm text-muted">It may have been turned off by the person who shared it.</p>
          </div>
        ) : (
          <>
            <div className="mt-8 mb-6">
              <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-fg">
                {heading}
                <span className="font-mono text-xs font-normal text-faint">{view ? view.count : rows.length}</span>
              </h1>
              {view && <p className="mt-1 text-sm text-muted">{describeView(view.f)}</p>}
              {info.collection_description && <p className="mt-1 max-w-prose text-sm text-muted">{info.collection_description}</p>}
            </div>

            {view ? (
              <ViewSections sections={view.sections} rowOf={view.rowOf} />
            ) : (
              <>
                {types.length > 1 && (
                  <div className="mb-6 flex flex-wrap gap-1">
                    {[null, ...types].map((t) => (
                      <button
                        key={t ?? 'all'}
                        type="button"
                        onClick={() => setType(t)}
                        aria-pressed={type === t}
                        className={clsx(
                          'h-8 rounded-full px-3 text-xs',
                          type === t
                            ? 'bg-raised font-medium text-fg shadow-[inset_0_0_0_1px_var(--color-line)]'
                            : 'text-muted hover:text-fg',
                        )}
                      >
                        {t ? TYPE_NAME[t] : 'All'}
                      </button>
                    ))}
                  </div>
                )}

                {visible.length === 0 ? (
                  <p className="py-16 text-center text-sm text-muted">Nothing here yet.</p>
                ) : isCollection ? (
                  <div className={grid}>
                    {visible.map((r, i) => (
                      <Card key={`${r.title}-${i}`} r={r} />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-10">
                    {SECTIONS.map((progress) => {
                      const list = visible.filter((r) => r.progress === progress)
                      if (!list.length) return null
                      return (
                        <section key={progress} className="space-y-3">
                          <h2 className="flex items-baseline gap-2 text-lg font-semibold tracking-tight text-fg">
                            {statusLabel(progress, type ?? (types.length === 1 ? types[0] : null))}
                            <span className="font-mono text-xs font-normal text-faint">{list.length}</span>
                          </h2>
                          <div className={grid}>
                            {list.map((r, i) => (
                              <Card key={`${r.title}-${i}`} r={r} />
                            ))}
                          </div>
                        </section>
                      )
                    })}
                  </div>
                )}
              </>
            )}

            <p className="mt-12 flex items-center gap-1.5 text-xs text-faint">
              <Heart className="size-3.5" /> Made with On Deck, a shortlist for the movies, shows, games and books you actually intend to
              get to.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
