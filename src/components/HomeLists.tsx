import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { RollingText } from './RollingText'
import { useArrivals, useLeaving } from '../lib/useLeaving'
import clsx from 'clsx'
import type { MediaType, UserItem } from '../types'
import { continueStat, weekDay, type Upcoming } from '../lib/home'
import { Cover } from './Cover'

const KIND: Record<MediaType, string> = { movie: 'Movie', tv: 'TV show', game: 'Game', book: 'Book' }

/** Section heading shared by Home's lists: title (a link when there's a matching view) and a count link. */
function ListHeader({ id, title, href, more }: { id: string; title: string; href?: string; more?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <h2 id={id} className="text-lg font-semibold tracking-tight text-fg">
        {title}
      </h2>
      {href && more && (
        // Quiet: lemon on Home is kept for the next action (the first Up next card).
        <Link to={href} className="hit text-sm text-muted hover:text-fg hover:underline">
          {more}
        </Link>
      )}
    </div>
  )
}

const MAX_ROWS = 5

/** Continue, after the Up next card: compact rows with the next step's number on the right. */
export function ContinueList({ items, total, href, filter }: { items: UserItem[]; total: number; href: string; filter: string }) {
  // A new type filter swaps the rows at once (`filter`); a title leaving otherwise folds away.
  const shown = useLeaving(items.slice(0, MAX_ROWS), (i) => i.id, filter)
  // A title moving up into a place one just left (dismissed, finished, moved to Up next) lifts in.
  const arrived = useArrivals(
    items.slice(0, MAX_ROWS).map((i) => i.id),
    filter,
  )
  if (shown.length === 0) return null
  return (
    <section aria-labelledby="continue" className="max-w-xl space-y-3">
      <ListHeader id="continue" title="Continue" href={href} more={`All ${total}`} />
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {shown.map(({ item, key, leaving }) => (
          <ContinueRow key={key} item={item} leaving={leaving} arriving={arrived.has(key)} />
        ))}
      </ul>
    </section>
  )
}

function ContinueRow({ item, leaving, arriving }: { item: UserItem; leaving: boolean; arriving?: boolean }) {
  const { title } = item
  const stat = continueStat(item)
  return (
    <li className={clsx(leaving && 'leave-y', arriving && !leaving && 'arrive')} inert={leaving}>
      <Link to={`/title/${title.id}`} className="flex min-w-0 items-center gap-3 px-3 py-2 hover:bg-raised">
        <div className="h-[42px] w-7 flex-none overflow-hidden rounded bg-raised">
          <Cover title={title} sizes="28px" loading="lazy" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg">{title.title}</p>
          <p className="mt-0.5 text-xs text-muted">{KIND[title.mediaType]}</p>
        </div>
        {(stat.num || stat.sub) && (
          <div className="flex-none text-right">
            {stat.num && (
              <p className="font-mono text-sm text-fg">
                <RollingText text={stat.num} />
              </p>
            )}
            {stat.sub && <p className="mt-0.5 text-xs text-muted">{stat.sub}</p>}
          </div>
        )}
      </Link>
    </li>
  )
}

/** Next 7 days: a dated list of releases, premieres and new episodes. */
export function WeekList({ upcoming, href, filter }: { upcoming: Upcoming[]; href: string; filter: string }) {
  const shown = useLeaving(upcoming, (u) => u.item.id, filter)
  const arrived = useArrivals(
    upcoming.map((u) => u.item.id),
    filter,
  )
  if (shown.length === 0) return null
  return (
    <section aria-labelledby="week" className="max-w-xl space-y-2">
      <ListHeader id="week" title="Next 7 days" href={href} more="Calendar" />
      <ul>
        {shown.map(({ item: u, key, leaving }) => (
          <li
            key={key}
            inert={leaving}
            className={clsx('border-b border-line last:border-b-0', leaving && 'leave-y', arrived.has(key) && !leaving && 'arrive')}
          >
            <Link to={`/title/${u.item.title.id}`} className="flex min-h-11 items-center gap-3 py-2 hover:text-accent-ink">
              <span className="w-20 flex-none text-xs text-muted tabular-nums">{weekDay(u)}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-fg">{u.item.title.title}</span>
              <span className={/^S\d/.test(u.label) ? 'font-mono text-xs text-muted' : 'text-xs text-muted'}>{u.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
