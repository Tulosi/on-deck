import { useState, type FormEvent } from 'react'
import { usePageTitle } from '../lib/usePageTitle'
import { Link, useNavigate, useParams } from 'react-router-dom'
import clsx from 'clsx'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Layers,
  ListFilter,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import { ListSkeleton, PageSkeleton } from '../components/LazyPage'
import { PageHeader } from '../components/PageHeader'
import { PosterCard } from '../components/PosterCard'
import { ShareCollection } from '../components/ShareLinks'
import { useAuth } from '../lib/auth'
import { collectionItems, useCollectionActions, useCollectionList, type Collection } from '../lib/collections'
import { DEFAULT_DEAL_PCT } from '../lib/home'
import { useProfile } from '../lib/integrations'
import { useHomePins, useNavLayout } from '../lib/navLayout'
import { toast } from '../lib/toast'
import { activeCount, parseFilters, sortLabel, typesLabel } from '../lib/filters'
import { useItems } from '../lib/library'
import { fullRelease } from '../lib/release'
import type { UserItem } from '../types'

const grid = 'grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-x-4 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]'
const input = 'h-9 w-full rounded-md border border-line bg-bg px-3 text-sm text-fg outline-none placeholder:text-faint focus:border-accent'
const button = 'flex h-9 items-center gap-2 rounded-md border border-line px-3 text-sm text-fg hover:border-accent disabled:opacity-60'
const primary =
  'flex h-9 items-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg hover:brightness-95 disabled:opacity-60'

/** Signed out: the collections are samples over the sample library. */
function SampleNote({ className }: { className?: string }) {
  return (
    <p className={clsx('text-muted', className)}>
      Sample collections over the sample library.{' '}
      <Link to="/login" className="hit text-accent-ink hover:underline">
        Sign in
      </Link>{' '}
      to make your own: named lists that can mix movies, shows, games and books.
    </p>
  )
}

/** Name + description form, for creating and renaming. */
function CollectionForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial?: { name: string; description: string | null }
  submitLabel: string
  busy: boolean
  onSubmit: (v: { name: string; description: string }) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) onSubmit({ name, description })
  }
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-line bg-surface p-4">
      <input
        name="name"
        autoFocus
        autoComplete="off"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Name, e.g. Co-op with Sam…"
        maxLength={80}
        aria-label="Collection name"
        className={input}
      />
      <input
        name="description"
        autoComplete="off"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Description (optional)…"
        maxLength={200}
        aria-label="Description"
        className={input}
      />
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !name.trim()} className={primary}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel} className={button}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** Up to four covers in a 2×2 tile. */
function Collage({ items }: { items: UserItem[] }) {
  const covers = items.slice(0, 4)
  return (
    <div className="grid aspect-[4/3] grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden rounded-lg border border-line bg-raised transition group-hover:border-accent">
      {covers.length === 0 ? (
        <div className="col-span-2 row-span-2 grid place-items-center text-faint">
          <Layers className="size-6" />
        </div>
      ) : (
        Array.from({ length: 4 }, (_, i) => {
          const t = covers[i]?.title
          return t?.coverUrl ? (
            <img key={t.id} src={t.coverUrl} alt="" loading="lazy" className="size-full object-cover" />
          ) : (
            <div
              key={t?.id ?? `empty-${i}`}
              className="grid size-full place-items-center bg-surface px-1 text-center text-[11px] text-faint"
            >
              {t?.title ?? ''}
            </div>
          )
        })
      )}
    </div>
  )
}

/**
 * A collection's titles: hand-picked in their order, or (smart) whatever its rules match right now. Archived titles
 * are left out unless `showArchived` (smart collections follow their own Archived rule instead).
 */
const itemsOf = (c: Collection, byId: Map<string, UserItem>, all: UserItem[], showArchived = false, dealPct = DEFAULT_DEAL_PCT) =>
  c.builtin || c.rules != null || !showArchived
    ? collectionItems(c, all, dealPct, byId)
    : c.itemIds.map((id) => byId.get(id)).filter((i): i is UserItem => !!i)

/**
 * Early Access collection: games with an announced 1.0 first, soonest first, each poster showing its 1.0 date;
 * then the ones still waiting for a date.
 */
function EarlyAccessGroups({ items }: { items: UserItem[] }) {
  const withDate = items
    .map((item) => ({ item, full: fullRelease(item.title) }))
    .filter((x) => x.full)
    .sort((a, b) => a.full!.date!.localeCompare(b.full!.date!))
    .map((x) => x.item)
  const without = items.filter((i) => !withDate.includes(i))
  const group = (title: string, list: UserItem[]) =>
    list.length > 0 && (
      <section className="mb-10">
        <h2 className="mb-4 text-sm font-semibold text-fg">
          {title} <span className="ml-1 font-normal text-faint">{list.length}</span>
        </h2>
        <div className={grid}>
          {list.map((item) => (
            <PosterCard key={item.id} item={item} showFullRelease />
          ))}
        </div>
      </section>
    )
  // Only one kind: no headings needed, just the posters (with their 1.0 dates).
  if (!withDate.length || !without.length)
    return (
      <div className={grid}>
        {items.map((item) => (
          <PosterCard key={item.id} item={item} showFullRelease />
        ))}
      </div>
    )
  return (
    <>
      {group('1.0 date announced', withDate)}
      {group('No 1.0 date yet', without)}
    </>
  )
}

/** "Games, 3 filters, sorted by Price" */
function rulesSummary(rules: string): string {
  const f = parseFilters(new URLSearchParams(rules))
  const n = activeCount(f)
  return [
    typesLabel(f.types) ?? 'All types',
    n ? `${n} filter${n === 1 ? '' : 's'}` : 'no filters',
    `sorted by ${sortLabel(f.sort, f.types)}`,
  ].join(', ')
}

function DefaultBadge() {
  return <span className="inline-flex items-center rounded-md border border-line px-1.5 py-0.5 text-xs text-muted">Default</span>
}

function SmartBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-accent/60 px-1.5 py-0.5 text-xs text-accent-ink">
      <ListFilter className="size-3" /> Smart
    </span>
  )
}

/** /collections: all your collections. */
export function Collections() {
  const { user, loading } = useAuth()
  const { allItems: items } = useItems()
  const { list: collections, isLoading } = useCollectionList()
  const { create } = useCollectionActions()
  const [creating, setCreating] = useState(false)
  usePageTitle('Collections')
  const navigate = useNavigate()
  const byId = new Map(items.map((i) => [i.id, i]))
  const dealPct = useProfile().data?.alert_settings?.deep_discount_pct ?? DEFAULT_DEAL_PCT

  const signedOut = !loading && !user

  return (
    <div>
      <PageHeader title="Collections" meta={isLoading ? undefined : String(collections.length)}>
        {!creating && !signedOut && (
          <button type="button" onClick={() => setCreating(true)} className={primary}>
            <Plus className="size-4" /> New collection
          </button>
        )}
      </PageHeader>

      {signedOut && <SampleNote className="-mt-3 mb-6 max-w-prose text-sm" />}
      {creating && (
        <div className="mb-6 max-w-md">
          <CollectionForm
            submitLabel="Create"
            busy={create.isPending}
            onCancel={() => setCreating(false)}
            onSubmit={(v) =>
              create.mutate(v, {
                onSuccess: (id) => {
                  setCreating(false)
                  navigate(`/collections/${id}`)
                },
              })
            }
          />
        </div>
      )}

      {isLoading ? (
        <ListSkeleton />
      ) : collections.length === 0 && !creating ? (
        <div className="mx-auto max-w-md py-16 text-center">
          <p className="text-sm text-muted">
            No collections yet. Make one for anything that cuts across types, like “Cyberpunk” or “Co-op with Sam”. You can also add a title
            to a collection from its page, or save Library filters as a <b>smart collection</b> that updates itself.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-6">
          {collections.map((c) => {
            const list = itemsOf(c, byId, items, false, dealPct)
            return (
              <Link key={c.id} to={`/collections/${c.id}`} className="group block">
                <Collage items={list} />
                {/* The name gets the whole line; its tags sit under it, so it's never cut to "Waitl…". */}
                <p className="mt-2 truncate text-sm font-medium text-fg">{c.name}</p>
                {(c.rules != null || c.builtin) && (
                  <div className="mt-1 mb-0.5 flex flex-wrap items-center gap-1.5">
                    {c.rules != null && <SmartBadge />}
                    {c.builtin && <DefaultBadge />}
                  </div>
                )}
                {c.description && <p className="line-clamp-2 text-xs text-muted">{c.description}</p>}
                <p className="text-xs text-faint tabular-nums">
                  {list.length} title{list.length === 1 ? '' : 's'}
                </p>
              </Link>
            )
          })}
        </div>
      )}
      {create.error && <p className="mt-4 text-sm text-bad">Couldn’t create the collection. Please try again.</p>}
    </div>
  )
}

/** /collections/:id — one collection. */
export function CollectionDetail() {
  const { id } = useParams()
  const { user, loading } = useAuth()
  const { allItems: items } = useItems()
  const { list: collections, isLoading } = useCollectionList()
  const { update, removeWithUndo, toggleItem, move } = useCollectionActions()
  const [editing, setEditing] = useState(false)
  const [arranging, setArranging] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  usePageTitle(collections.find((c) => c.id === id)?.name ?? 'Collection')
  const navigate = useNavigate()
  const dealPct = useProfile().data?.alert_settings?.deep_discount_pct ?? DEFAULT_DEAL_PCT
  const [layout, saveLayout] = useNavLayout()
  const [pins, togglePin] = useHomePins()

  const signedOut = !loading && !user
  if (isLoading) return <PageSkeleton />
  const c = collections.find((x) => x.id === id)
  if (!c) {
    return (
      <div className="py-16 text-center">
        <p className="text-fg">That collection doesn’t exist.</p>
        <Link to="/collections" className="mt-4 inline-block text-sm text-accent-ink hover:underline">
          All collections
        </Link>
      </div>
    )
  }
  const byId = new Map(items.map((i) => [i.id, i]))
  const list = itemsOf(c, byId, items, showArchived, dealPct)
  const smart = c.rules != null
  // A deals collection shows the price chip on every poster, owned games included.
  const dealView = smart && parseFilters(new URLSearchParams(c.rules!)).deal.length > 0
  const builtin = !!c.builtin
  const earlyAccessView = c.id === 'default-early-access'
  const archivedHere = smart ? 0 : c.itemIds.filter((id) => byId.get(id)?.archivedAt).length

  return (
    <div>
      <Link to="/collections" className="hit mb-3 inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg">
        <ArrowLeft className="size-3.5" /> Collections
      </Link>

      {editing ? (
        <div className="mb-6 max-w-md">
          <CollectionForm
            initial={c}
            submitLabel="Save"
            busy={update.isPending}
            onCancel={() => setEditing(false)}
            onSubmit={(v) => update.mutate({ id: c.id, ...v }, { onSuccess: () => setEditing(false) })}
          />
        </div>
      ) : (
        <>
          <PageHeader title={c.name} meta={String(list.length)}>
            {/* Signed out it's all sample data: look, don't change. */}
            <div className={clsx('flex flex-wrap gap-2', signedOut && 'hidden')}>
              {/* Deals already has its own row on Home. */}
              {c.id !== 'default-deals' && (
                <button
                  type="button"
                  onClick={() => {
                    const pinning = !pins.includes(c.id)
                    togglePin(c.id)
                    toast({
                      message: pinning
                        ? list.length
                          ? 'Pinned. It shows on Home.'
                          : 'Pinned. It shows on Home once it has titles.'
                        : 'Unpinned from Home.',
                      key: `pin-${c.id}`,
                    })
                  }}
                  className={button}
                  title={pins.includes(c.id) ? 'Take this row off Home' : 'Show this collection as a row on Home'}
                >
                  {pins.includes(c.id) ? <PinOff className="size-4" aria-hidden="true" /> : <Pin className="size-4" aria-hidden="true" />}
                  {pins.includes(c.id) ? 'Unpin from Home' : 'Pin to Home'}
                </button>
              )}
              {builtin && (
                <button
                  type="button"
                  onClick={() => {
                    saveLayout('hidden', [...new Set([...(layout.hidden ?? []), c.id])])
                    navigate('/collections')
                  }}
                  className={button}
                  title="Hide this default collection. Turn it back on in Settings → Collections."
                >
                  <EyeOff className="size-4" /> Hide this collection
                </button>
              )}
              {smart && !builtin && (
                <Link to={`/library?${c.rules}${c.rules ? '&' : ''}smart=${c.id}`} className={button}>
                  <SlidersHorizontal className="size-4" /> Edit rules
                </Link>
              )}
              {!smart && list.length > 1 && (
                <button
                  type="button"
                  onClick={() => setArranging((a) => !a)}
                  className={clsx(button, arranging && 'border-accent')}
                  aria-pressed={arranging}
                >
                  {arranging ? 'Done' : 'Arrange'}
                </button>
              )}
              {!builtin && (
                <button type="button" onClick={() => setEditing(true)} className={button}>
                  <Pencil className="size-4" /> Rename
                </button>
              )}
              {!builtin && (
                <button
                  type="button"
                  onClick={() => removeWithUndo(c, () => navigate('/collections'))}
                  className={clsx(button, 'hover:border-bad hover:text-bad')}
                >
                  <Trash2 className="size-4" /> Delete
                </button>
              )}
            </div>
          </PageHeader>
          {c.description && <p className="-mt-4 mb-3 max-w-prose text-sm text-muted">{c.description}</p>}
          {smart && (
            <p className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">
              <SmartBadge />
              {builtin && <DefaultBadge />}
              {builtin && c.id === 'default-deals'
                ? `Updates itself: games you want at a historical low or ${dealPct}%+ off (your deep-discount setting).`
                : `Updates itself: ${rulesSummary(c.rules!)}.`}
              <Link to={`/library?${c.rules}`} className="text-accent-ink hover:underline">
                Open in Library
              </Link>
            </p>
          )}
          {signedOut ? (
            <SampleNote className="mb-6 max-w-prose text-xs" />
          ) : builtin ? (
            <p className="mb-6 text-xs text-faint">A default collection. It can be hidden but not changed, and can’t be shared yet.</p>
          ) : (
            <div className="mb-6">
              <ShareCollection collectionId={c.id} name={c.name} />
            </div>
          )}
          {archivedHere > 0 && (
            <p className="-mt-3 mb-5 text-xs text-faint">
              {showArchived
                ? `Showing ${archivedHere} archived title${archivedHere === 1 ? '' : 's'}. `
                : `${archivedHere} archived title${archivedHere === 1 ? ' is' : 's are'} hidden by default. `}
              <button type="button" onClick={() => setShowArchived((v) => !v)} className="text-accent-ink hover:underline">
                {showArchived ? 'Hide' : 'Show'}
              </button>
            </p>
          )}
        </>
      )}

      {list.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted">
          {smart ? (
            'Nothing in your library matches these rules right now. It’ll fill up as your library changes.'
          ) : (
            <>
              Nothing here yet. Open any title in your library and use <b>Collections</b> on its page to add it.
            </>
          )}
        </p>
      ) : earlyAccessView ? (
        <EarlyAccessGroups items={list} />
      ) : (
        <div className={grid}>
          {list.map((item, index) => (
            <div key={item.id} className="relative">
              <PosterCard item={item} showDeal={dealView} />
              {arranging && (
                <div className="absolute inset-x-1 top-1 flex justify-between gap-1">
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => move.mutate({ collectionId: c.id, itemId: item.id, by: -1 })}
                      aria-label={`Move ${item.title.title} earlier`}
                      className="grid size-7 place-items-center rounded-md bg-bg/90 text-fg shadow disabled:opacity-30"
                    >
                      <ChevronLeft className="size-4" />
                    </button>
                    <button
                      type="button"
                      disabled={index === list.length - 1}
                      onClick={() => move.mutate({ collectionId: c.id, itemId: item.id, by: 1 })}
                      aria-label={`Move ${item.title.title} later`}
                      className="grid size-7 place-items-center rounded-md bg-bg/90 text-fg shadow disabled:opacity-30"
                    >
                      <ChevronRight className="size-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleItem.mutate({ collectionId: c.id, itemId: item.id, add: false })}
                    aria-label={`Remove ${item.title.title} from ${c.name}`}
                    className="grid size-7 place-items-center rounded-md bg-bg/90 text-fg shadow hover:text-bad"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
