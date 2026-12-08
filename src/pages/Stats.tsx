// Stats: what you've finished, what's waiting, and whether the list is shrinking. Everything is worked out
// in the browser from the library already loaded (no extra requests). Hours are estimates: runtimes, episode
// counts, time to beat and page counts, with Steam / GOG playtime where it's linked.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  AreaChart as AreaIcon,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Eye,
  EyeOff,
  Layers,
  LineChart as LineIcon,
  PieChart as DonutIcon,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react'
import { useItems } from '../lib/library'
import { usePageTitle } from '../lib/usePageTitle'
import { hoursToBeat } from '../lib/filters'
import { completion, seasonsOf } from '../lib/seasons'
import { mediaLabels, type MediaType, type Priority, type UserItem } from '../types'
import { playedOf } from '../lib/gameSource'
import { Bone, BoneText, Loading } from '../components/Skeleton'

type Kind = MediaType
const KINDS: { id: Kind; label: string }[] = [
  { id: 'movie', label: 'Movies' },
  { id: 'tv', label: 'TV' },
  { id: 'game', label: 'Games' },
  { id: 'book', label: 'Books' },
]
const color = (k: Kind) => `var(--s-${k})`

/**
 * Which types to count: the one type filter on both Logbook tabs; at least one stays on. On Stats each type wears its
 * chart colour, so the chips are the charts' key (`legend`); on History nothing else uses those colours, so the chips
 * are plain. On phones the row scrolls instead of wrapping.
 */
export function KindChips({ value, onChange, legend = true }: { value: Kind[]; onChange: (kinds: Kind[]) => void; legend?: boolean }) {
  return (
    <div
      role="group"
      aria-label="Media types"
      className="no-scrollbar -mx-4 flex w-[calc(100%+2rem)] gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:w-auto sm:flex-wrap sm:px-0"
    >
      {KINDS.map((k) => {
        const on = value.includes(k.id)
        const last = on && value.length === 1
        return (
          <button
            key={k.id}
            type="button"
            aria-pressed={on}
            aria-disabled={last || undefined}
            title={last ? 'At least one type stays on' : undefined}
            aria-description={last ? 'At least one type stays on' : undefined}
            onClick={() => {
              if (last) return
              const next = on ? value.filter((x) => x !== k.id) : [...value, k.id]
              onChange(KINDS.map((x) => x.id).filter((x) => next.includes(x)))
            }}
            className={`flex h-11 shrink-0 items-center gap-2 rounded-full border px-3 text-sm sm:h-8 ${on ? 'border-line bg-raised text-fg' : 'border-dashed border-line text-faint'}`}
          >
            {legend && (
              <span
                className="size-2.5 rounded-full"
                style={{ background: on ? color(k.id) : 'transparent', boxShadow: on ? undefined : `inset 0 0 0 1.5px ${color(k.id)}` }}
                aria-hidden
              />
            )}
            {k.label}
          </button>
        )
      })}
    </div>
  )
}
const DONE = 'var(--color-accent-ink)'

// ─── Estimates ─────────────────────────────────────────────────────────────────────────────────────────────
const num = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null)
const EPISODE_MINUTES = 45
const PAGES_PER_HOUR = 40

/**
 * Rough hours a title takes. A finished title prefers what you actually spent (Steam playtime); a waiting one
 * counts only what's left (episodes not yet watched, time to beat less what you've played).
 */
function hoursOf(i: UserItem, finished: boolean): number {
  const d = i.title.details ?? {}
  switch (i.title.mediaType) {
    case 'movie':
      return (num(d.runtime) ?? 120) / 60
    case 'tv': {
      const all = num(d.number_of_episodes) ?? 10
      if (finished) return (all * EPISODE_MINUTES) / 60
      const seasons = seasonsOf(i)
      const c = seasons.length ? completion(i, seasons) : null
      const left = c && c.aired ? Math.max(0, c.aired - c.watched - c.ignored) : all
      return (left * EPISODE_MINUTES) / 60
    }
    case 'game': {
      const played = num(playedOf(i).minutes)
      if (finished && played) return played / 60
      const total = hoursToBeat(i) ?? 20
      // At least a tenth of the estimate stays: being past the usual time doesn't mean it's done.
      return played ? Math.max(total * 0.1, total - played / 60) : total
    }
    case 'book':
      return (num(d.pages) ?? 350) / PAGES_PER_HOUR
  }
}

const isWaiting = (i: UserItem) => !i.archivedAt && (i.progress === 'wanted' || i.progress === 'in_progress' || i.progress === 'stalled')

// ─── Days ──────────────────────────────────────────────────────────────────────────────────────────────────
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
type Finish = { at: Date; kind: Kind; hours: number; item: UserItem }
type Add = { at: Date; kind: Kind }

/**
 * Added as already done: finished within a couple of minutes of being added, with no earlier finishes. That's
 * what an import of your watch history (or logging something you've just seen) looks like. These never sat on
 * the list, so they're left out of adds, finishes and your pace; otherwise one import day swamps every chart.
 */
const ADDED_DONE_MS = 2 * 60 * 1000
const addedAsDone = (i: UserItem) =>
  !i.pastCompletions?.length && !!i.addedAt && !!i.completedAt && Math.abs(+new Date(i.completedAt) - +new Date(i.addedAt)) < ADDED_DONE_MS

function events(all: UserItem[]) {
  const finishes: Finish[] = []
  const adds: Add[] = []
  for (const i of all) {
    if (addedAsDone(i)) continue
    const kind = i.title.mediaType
    if (i.addedAt) adds.push({ at: new Date(i.addedAt), kind })
    const dates = [...(i.pastCompletions ?? [])]
    if (i.progress === 'completed' && i.completedAt) dates.push(i.completedAt)
    // Only the latest finish knows the Steam hours; earlier ones use the estimate.
    dates.forEach((at, n) => finishes.push({ at: new Date(at), kind, hours: hoursOf(i, n === dates.length - 1), item: i }))
  }
  return { finishes: finishes.filter((f) => !isNaN(+f.at)), adds: adds.filter((a) => !isNaN(+a.at)) }
}

type Range = '30d' | '90d' | '12m' | 'year' | 'all'
type Unit = 'day' | 'week' | 'month'
/** "Nothing finished in …" */
const RANGE_PHRASE: Record<Range, string> = {
  '30d': 'the last 30 days',
  '90d': 'the last 90 days',
  '12m': 'the last 12 months',
  year: 'this year',
  all: 'all time',
}
const RANGES: { id: Range; label: string; short: string }[] = [
  { id: '30d', label: '30 days', short: '30d' },
  { id: '90d', label: '90 days', short: '90d' },
  { id: '12m', label: '12 months', short: '12m' },
  { id: 'year', label: 'This year', short: String(new Date().getFullYear()) },
  { id: 'all', label: 'All time', short: 'All' },
]

function rangeStart(range: Range, today: Date, earliest: Date): { start: Date; unit: Unit } {
  const s = new Date(today)
  if (range === '30d') s.setDate(s.getDate() - 29)
  else if (range === '90d') s.setDate(s.getDate() - 89)
  else if (range === '12m') s.setMonth(s.getMonth() - 11, 1)
  else if (range === 'year') s.setMonth(0, 1)
  else return { start: startOfDay(earliest < today ? earliest : today), unit: 'month' }
  return { start: s, unit: range === '30d' ? 'day' : range === '90d' ? 'week' : 'month' }
}

const fmtMonth = new Intl.DateTimeFormat(undefined, { month: 'short' })
const fmtMonthYear = new Intl.DateTimeFormat(undefined, { month: 'short', year: '2-digit' })
const fmtMonthLong = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const fmtDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

type Bucket = { key: string; label: string; long: string; added: number; finished: number; hours: number; backlog?: number } & Record<
  Kind,
  number
>

function bucketOf(d: Date, unit: Unit, spansYears: boolean) {
  if (unit === 'day') return { key: dayKey(d), label: fmtDay.format(d), long: fmtDay.format(d) }
  if (unit === 'week') {
    const s = startOfDay(d)
    s.setDate(s.getDate() - ((s.getDay() + 6) % 7))
    return { key: dayKey(s), label: fmtDay.format(s), long: `Week of ${fmtDay.format(s)}` }
  }
  return {
    key: `${d.getFullYear()}-${d.getMonth()}`,
    label: (spansYears ? fmtMonthYear : fmtMonth).format(d),
    long: fmtMonthLong.format(d),
  }
}

/** Every period from start to today (empty ones included, so the axis doesn't skip), with the events in it. */
function buckets(start: Date, today: Date, unit: Unit, finishes: Finish[], adds: Add[]): Bucket[] {
  const spansYears = start.getFullYear() !== today.getFullYear()
  const map = new Map<string, Bucket>()
  for (let d = startOfDay(start); d <= today; d.setDate(d.getDate() + 1)) {
    const b = bucketOf(d, unit, spansYears)
    if (!map.has(b.key)) map.set(b.key, { ...b, added: 0, finished: 0, hours: 0, movie: 0, tv: 0, game: 0, book: 0 })
  }
  for (const a of adds) {
    const b = map.get(bucketOf(a.at, unit, spansYears).key)
    if (b) b.added++
  }
  for (const f of finishes) {
    const b = map.get(bucketOf(f.at, unit, spansYears).key)
    if (!b) continue
    b.finished++
    b[f.kind]++
    b.hours += f.hours
  }
  for (const b of map.values()) b.hours = Math.round(b.hours)
  const out = [...map.values()]
  // Months across two years: "Nov 25", then plain "Dec", "Jan 26", "Feb"… so a year of labels fits a half-width card.
  if (unit === 'month' && spansYears)
    out.forEach((b, i) => {
      const [y, m] = b.key.split('-').map(Number)
      const d = new Date(y, m, 1)
      b.label = i === 0 || m === 0 ? fmtMonthYear.format(d) : fmtMonth.format(d)
    })
  return out
}

// ─── Saved preferences (this device) ───────────────────────────────────────────────────────────────────────
type Style = 'bar' | 'line' | 'area' | 'stack' | 'donut'
type CardId = 'flow' | 'activity' | 'byType' | 'time' | 'priority' | 'sources' | 'ratings' | 'oldest'
const CARDS: { id: CardId; title: string }[] = [
  { id: 'flow', title: 'Backlog in and out' },
  { id: 'activity', title: 'Activity' },
  { id: 'byType', title: 'Finished by type' },
  { id: 'time', title: 'Time spent' },
  { id: 'priority', title: 'Does priority pay off?' },
  { id: 'sources', title: 'Where you watch' },
  { id: 'ratings', title: 'Hits and misses' },
  { id: 'oldest', title: 'Waiting longest' },
]
type FlowView = 'flow' | 'size'
type Prefs = { range: Range; kinds: Kind[]; hidden: CardId[]; styles: Partial<Record<CardId, Style>>; flowView: FlowView }
const DEFAULTS: Prefs = { range: '12m', kinds: ['movie', 'tv', 'game', 'book'], hidden: [], styles: {}, flowView: 'flow' }
const PREFS_KEY = 'od-stats'
function loadPrefs(): Prefs {
  try {
    const p = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') } as Prefs
    if (!RANGES.some((r) => r.id === p.range)) p.range = DEFAULTS.range
    p.kinds = KINDS.map((k) => k.id).filter((k) => p.kinds?.includes(k))
    if (!p.kinds.length) p.kinds = DEFAULTS.kinds
    // Earlier versions kept the list-size view as an "area" chart style.
    if (p.styles?.flow === 'area') {
      p.flowView = 'size'
      p.styles = { ...p.styles, flow: 'bar' }
    }
    if (p.flowView !== 'size') p.flowView = 'flow'
    return p
  } catch {
    return DEFAULTS
  }
}
function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch {
    /* private window: preferences just don't stick */
  }
}

// ─── Motion: numbers roll and charts reshape; both off with reduced motion ─────────────────────────────────
const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const anim = { isAnimationActive: !reduced, animationDuration: 450, animationEasing: 'ease-out' as const }

function useRolling(target: number) {
  const [v, setV] = useState(target)
  const from = useRef(target)
  useEffect(() => {
    if (reduced) {
      from.current = target
      setV(target)
      return
    }
    const start = performance.now()
    const a = from.current
    let raf = 0
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 500)
      setV(a + (target - a) * (1 - Math.pow(1 - k, 3)))
      if (k < 1) raf = requestAnimationFrame(tick)
      else from.current = target
    }
    raf = requestAnimationFrame(tick)
    return () => {
      from.current = target
      cancelAnimationFrame(raf)
    }
  }, [target])
  return v
}

function Rolling({ value, format }: { value: number; format: (n: number) => string }) {
  return <>{format(useRolling(value))}</>
}

const whole = (n: number) => Math.round(n).toLocaleString()

// ─── Small pieces ──────────────────────────────────────────────────────────────────────────────────────────
/** A radio group: one Tab stop, arrow keys (and Home/End) move and choose, as in Settings' theme switch. */
function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: { id: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
  label: string
}) {
  const group = useRef<HTMLDivElement>(null)
  const onKey = (e: KeyboardEvent) => {
    const i = options.findIndex((o) => o.id === value)
    const n = options.length
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (i + 1) % n
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : -1
    if (next < 0) return
    e.preventDefault()
    onChange(options[next].id)
    group.current?.querySelectorAll<HTMLButtonElement>('[role=radio]')[next]?.focus()
  }
  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKey}
      className="inline-flex max-w-full overflow-x-auto rounded-md border border-line bg-surface p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          tabIndex={value === o.id ? 0 : -1}
          aria-checked={value === o.id}
          title={o.title}
          aria-label={o.title}
          onClick={() => onChange(o.id)}
          className={`ring-inset flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded px-2 text-sm whitespace-nowrap sm:h-8 sm:min-w-8 sm:px-2.5 ${value === o.id ? 'bg-raised font-medium text-fg' : 'text-muted hover:text-fg'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

type Series = { key: string; label: string; color: string }

function ChartTooltip({
  active,
  payload,
  rows,
  unit,
}: {
  active?: boolean
  payload?: { payload: Record<string, unknown> }[]
  rows: Series[]
  unit?: string
}) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div className="min-w-36 rounded-md border border-line bg-raised px-3 py-2 text-sm shadow-lg">
      <p className="mb-1 text-xs text-muted">{String(p.long ?? p.label ?? '')}</p>
      {rows.map((r) => (
        <div key={r.key} className="flex items-center gap-2">
          <span className="h-0.5 w-3 rounded" style={{ background: r.color }} aria-hidden />
          <span className="font-semibold tabular-nums text-fg">
            {Number(p[r.key] ?? 0).toLocaleString()}
            {unit}
          </span>
          <span className="text-muted">{r.label}</span>
        </div>
      ))}
    </div>
  )
}

function Legend({ items, line }: { items: { label: string; color: string }[]; line?: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className={line ? 'h-0.5 w-3 rounded' : 'size-2.5 rounded-sm'} style={{ background: i.color }} aria-hidden />
          {i.label}
        </li>
      ))}
    </ul>
  )
}

function DataTable({ cols, rows }: { cols: { key: string; label: string }[]; rows: Record<string, ReactNode>[] }) {
  return (
    <div className="max-h-64 overflow-auto rounded-md border border-line">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-raised text-left text-xs text-muted">
          <tr>
            {cols.map((c, i) => (
              <th key={c.key} scope="col" className={`px-3 py-2 font-medium ${i ? 'text-right' : ''}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, n) => (
            <tr key={n}>
              {cols.map((c, i) => (
                <td key={c.key} className={`px-3 py-1.5 ${i ? 'text-right tabular-nums' : 'text-fg'}`}>
                  {r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const STYLE_OPTS: Record<Style, { label: ReactNode; title: string }> = {
  bar: { label: <BarChart3 className="size-4" />, title: 'Bars' },
  stack: { label: <Layers className="size-4" />, title: 'Stacked' },
  line: { label: <LineIcon className="size-4" />, title: 'Lines' },
  area: { label: <AreaIcon className="size-4" />, title: 'Area' },
  donut: { label: <DonutIcon className="size-4" />, title: 'Donut' },
}

function Card({
  title,
  scope,
  description,
  styles,
  style,
  onStyle,
  views,
  table,
  children,
  wide,
  readout,
  empty,
}: {
  title: string
  scope: string
  description: string
  styles?: Style[]
  style?: Style
  onStyle?: (s: Style) => void
  views?: ReactNode
  table?: ReactNode
  children: ReactNode
  wide?: boolean
  readout?: ReactNode
  empty?: string | null
}) {
  const [showTable, setShowTable] = useState(false)
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className={`flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4 sm:p-5 ${wide ? 'lg:col-span-2' : ''}`}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h2 id={id} className="text-base font-semibold text-fg">
              {title}
            </h2>
            {/* Which stretch of time this card covers: not every card follows the range picker. */}
            <span className="text-xs text-faint">{scope}</span>
          </div>
          <p className="text-sm text-muted">{description}</p>
          {views && <div className="mt-3">{views}</div>}
          {readout && !empty && (
            <div className="mt-3" aria-live="polite">
              {readout}
            </div>
          )}
        </div>
        {/* The controls stay when a card is empty, so you can always switch back. */}
        {((styles && style && onStyle) || table) && (
          <div className="flex shrink-0 items-center gap-2">
            {styles && style && onStyle && !showTable && (
              <Segmented
                label={`${title} chart style`}
                value={style}
                onChange={onStyle}
                options={styles.map((s) => ({ id: s, ...STYLE_OPTS[s] }))}
              />
            )}
            {table && (
              <button
                type="button"
                onClick={() => setShowTable((v) => !v)}
                aria-pressed={showTable}
                title="Show as table"
                aria-label="Show as table"
                className={`flex size-11 items-center justify-center rounded-md border sm:size-8 ${showTable ? 'border-accent text-fg' : 'border-line text-muted hover:text-fg'}`}
              >
                <Table2 className="size-4" />
              </button>
            )}
          </div>
        )}
      </header>
      {empty ? (
        <p className="rounded-md border border-dashed border-line px-4 py-6 text-sm text-muted">{empty}</p>
      ) : showTable ? (
        table
      ) : (
        children
      )}
    </section>
  )
}

const axis = { stroke: 'var(--color-faint)', fontSize: 12, tickLine: false, axisLine: false } as const

/**
 * Charts are pictures to assistive tech (each card's table view carries the numbers), so Recharts' keyboard
 * layer is off: it made every chart an unnamed "application" Tab stop whose cursor the header readout couldn't follow.
 */
const noKeys = { accessibilityLayer: false } as const

function TimeChart({
  data,
  style,
  series,
  unit,
  onScrub,
  label,
}: {
  data: Bucket[]
  style: Style
  series: Series[]
  unit?: string
  onScrub?: (b: Bucket | null) => void
  label: string
}) {
  const gid = useId().replace(/:/g, '')
  const scrub = onScrub
    ? {
        onMouseMove: (st: { activeTooltipIndex?: number | string | null }) => {
          const i = Number(st?.activeTooltipIndex)
          onScrub(Number.isInteger(i) && data[i] ? data[i] : null)
        },
        onMouseLeave: () => onScrub(null),
      }
    : {}
  const common = { data, margin: { top: 8, right: 8, bottom: 0, left: -16 }, ...noKeys, ...scrub }
  // Whole-number ticks that stop at the data: a top value of 1 reads 0–1, not 0–4.
  const top = Math.max(
    1,
    ...data.map((b) =>
      style === 'stack' || style === 'area'
        ? series.reduce((t, s) => t + Number(b[s.key as keyof Bucket] ?? 0), 0)
        : Math.max(...series.map((s) => Number(b[s.key as keyof Bucket] ?? 0))),
    ),
  )
  const grid = <CartesianGrid vertical={false} stroke="var(--s-grid)" strokeDasharray="2 4" />
  const x = <XAxis dataKey="label" {...axis} minTickGap={8} interval={data.length <= 13 ? 0 : 'preserveStartEnd'} />
  const y = <YAxis {...axis} allowDecimals={false} width={44} domain={[0, top <= 4 ? top : 'auto']} tickCount={top <= 4 ? top + 1 : 5} />
  const cursor =
    style === 'line' || style === 'area'
      ? { stroke: 'var(--color-faint)', strokeWidth: 1, strokeDasharray: '3 3' }
      : { fill: 'var(--color-raised)', opacity: 0.6 }
  // With a readout in the card header, the floating box is dropped (the header carries the numbers).
  const tip = <Tooltip cursor={cursor} content={onScrub ? () => null : <ChartTooltip rows={series} unit={unit} />} />
  return (
    <div className="h-64" role="img" aria-label={`${label} Use Show as table for the numbers.`}>
      <ResponsiveContainer width="100%" height="100%">
        {style === 'line' ? (
          <LineChart {...common}>
            {grid}
            {x}
            {y}
            {tip}
            {series.map((s) => (
              <Line
                key={s.key}
                dataKey={s.key}
                stroke={s.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--color-surface)' }}
                type="monotone"
                {...anim}
              />
            ))}
          </LineChart>
        ) : style === 'area' ? (
          <AreaChart {...common}>
            <defs>
              {series.map((s) => (
                <linearGradient key={s.key} id={`${gid}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={s.color} stopOpacity={0.45} />
                  <stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
                </linearGradient>
              ))}
            </defs>
            {grid}
            {x}
            {y}
            {tip}
            {series.map((s) => (
              <Area
                key={s.key}
                dataKey={s.key}
                stackId="a"
                stroke={s.color}
                strokeWidth={2}
                fill={`url(#${gid}-${s.key})`}
                type="monotone"
                activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--color-surface)' }}
                {...anim}
              />
            ))}
          </AreaChart>
        ) : (
          <BarChart {...common} barGap={2} barCategoryGap={data.length > 20 ? '20%' : '30%'}>
            {grid}
            {x}
            {y}
            {tip}
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId={style === 'stack' ? 'a' : undefined}
                fill={s.color}
                stroke="var(--color-surface)"
                strokeWidth={style === 'stack' ? 1 : 0}
                radius={style === 'stack' ? (i === series.length - 1 ? [4, 4, 0, 0] : 0) : [4, 4, 0, 0]}
                maxBarSize={28}
                {...anim}
              />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  )
}

/** A small trend line for a headline tile (no axes; the tile's number is the reading). */
function Spark({ data, k, color, fit }: { data: Bucket[]; k: keyof Bucket; color: string; fit?: boolean }) {
  const gid = useId().replace(/:/g, '')
  if (data.length < 2) return null
  return (
    <div className="mt-3 h-10" aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        {/* Decoration beside the tile's number: no Tab stop (it's hidden from screen readers too). */}
        <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          {/* A level that barely moves (list size) would draw as a solid slab from zero: fit it to its own range. */}
          {fit && <YAxis hide domain={['dataMin - 1', 'dataMax + 1']} />}
          <Area dataKey={k as string} stroke={color} strokeWidth={1.5} fill={`url(#${gid})`} type="monotone" {...anim} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Finished per day, a year at a glance: one column per week, Monday at the top. */
function heatCells(finishes: Finish[], today: Date) {
  const counts = new Map<string, number>()
  for (const f of finishes) counts.set(dayKey(f.at), (counts.get(dayKey(f.at)) ?? 0) + 1)
  const start = startOfDay(today)
  start.setDate(start.getDate() - 52 * 7 - ((start.getDay() + 6) % 7))
  const cells: { date: Date; n: number }[] = []
  for (const d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) cells.push({ date: new Date(d), n: counts.get(dayKey(d)) ?? 0 })
  return cells
}

/** The heatmap as a table: finished and active days per month, for the table view and screen readers. */
function heatMonths(cells: { date: Date; n: number }[]) {
  const map = new Map<string, { long: string; finished: number; days: number }>()
  for (const c of cells) {
    const key = `${c.date.getFullYear()}-${c.date.getMonth()}`
    const m = map.get(key) ?? map.set(key, { long: fmtMonthLong.format(c.date), finished: 0, days: 0 }).get(key)!
    m.finished += c.n
    if (c.n) m.days++
  }
  return [...map.values()]
}

function Heatmap({ cells }: { cells: { date: Date; n: number }[] }) {
  const { weeks, total, active, streak, months } = useMemo(() => {
    const weeks: (typeof cells)[] = []
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
    let streak = 0
    // Today with nothing yet doesn't break a streak that ran to yesterday.
    for (let i = cells.length - (cells[cells.length - 1].n ? 1 : 2); i >= 0 && cells[i].n; i--) streak++
    // A month label over the first week that starts in that month.
    // The first column only gets a label if its month runs at least 3 weeks (else it crowds the next one).
    const months = weeks.map((w, i) => {
      const starts = i === 0 || w[0].date.getMonth() !== weeks[i - 1][0].date.getMonth()
      if (!starts) return ''
      if (i === 0 && weeks.slice(1, 3).some((x) => x[0].date.getMonth() !== w[0].date.getMonth())) return ''
      return fmtMonth.format(w[0].date)
    })
    return { weeks, total: cells.reduce((s, c) => s + c.n, 0), active: cells.filter((c) => c.n).length, streak, months }
  }, [cells])
  const step = (n: number) => Math.min(n, 3)
  // The lightest step still clears 3:1 against the card in both themes (--s-heat1 / --s-heat2).
  const fill = ['var(--color-raised)', 'var(--s-heat1)', 'var(--s-heat2)', DONE]
  const [hover, setHover] = useState<{ date: Date; n: number } | null>(null)
  // On narrow screens the year scrolls sideways: open on the latest weeks.
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth
  }, [])
  const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted" aria-live="polite">
        {hover ? (
          <>
            <span className="font-semibold tabular-nums text-fg">{hover.n}</span> finished on {dayFmt.format(hover.date)}
          </>
        ) : (
          <>
            <span className="font-semibold tabular-nums text-fg">{total}</span> finished on {active} {active === 1 ? 'day' : 'days'} in the
            last year{streak > 1 ? `, ${streak} days in a row lately` : ''}
          </>
        )}
      </p>
      <div ref={scroller} className="overflow-x-auto pb-1">
        {/* One picture for screen readers (the per-month table carries the detail), not 371 separate days. */}
        <div
          role="img"
          aria-label={`Finished per day over the last year: ${total} on ${active} ${active === 1 ? 'day' : 'days'}. Use Show as table for each month.`}
          className="grid min-w-[40rem] gap-[3px]"
          style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`, maxWidth: `${weeks.length * 1.5}rem` }}
          onMouseLeave={() => setHover(null)}
        >
          {weeks.map((w, i) => (
            <div key={i} className="grid content-start gap-[3px]">
              {/* Out of flow, so a label never widens its week's column. */}
              <span className="relative h-4" aria-hidden>
                <span className="absolute top-0 left-0 text-[11px] leading-4 whitespace-nowrap text-faint">{months[i]}</span>
              </span>
              {w.map((c) => (
                <span
                  key={c.date.toDateString()}
                  aria-hidden
                  onMouseEnter={() => setHover(c)}
                  onClick={() => setHover(c)}
                  className={`aspect-square w-full rounded-[3px] ${hover === c ? 'outline outline-1 outline-offset-1 outline-[var(--color-fg)]' : ''}`}
                  style={{ background: fill[step(c.n)] }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1.5 text-xs text-faint">
        Less{' '}
        {fill.map((f, i) => (
          <span key={i} className="size-3 rounded-[3px]" style={{ background: f }} aria-hidden />
        ))}{' '}
        More
      </div>
    </div>
  )
}

/** Hours by type as a donut: the centre reads out the slice you're on, and the legend and slices light each other. */
function Donut({ rows }: { rows: { id: Kind; label: string; hours: number }[] }) {
  const [active, setActive] = useState<number | null>(null)
  const shown = rows.filter((r) => r.hours > 0)
  const total = shown.reduce((s, r) => s + r.hours, 0)
  const cur = active == null ? null : shown[active]
  return (
    <div className="flex flex-wrap items-center gap-6">
      <div
        className="relative size-44 shrink-0"
        role="img"
        aria-label={`Donut chart of estimated hours by type, ${whole(total)} hours in total.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <PieChart {...noKeys}>
            <Pie
              rootTabIndex={-1}
              data={shown}
              dataKey="hours"
              nameKey="label"
              innerRadius="68%"
              outerRadius="100%"
              paddingAngle={shown.length > 1 ? 2 : 0}
              cornerRadius={4}
              stroke="none"
              onMouseLeave={() => setActive(null)}
              onMouseEnter={(_: unknown, i: number) => setActive(i)}
              {...anim}
            >
              {shown.map((r, i) => (
                <Cell key={r.id} fill={color(r.id)} opacity={active == null || active === i ? 1 : 0.35} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums">
            <Rolling value={cur ? cur.hours : total} format={(n) => `${whole(n)}h`} />
          </span>
          <span className="text-xs text-muted">{cur ? cur.label : 'in total'}</span>
        </div>
      </div>
      <ul className="min-w-40 flex-1 space-y-1">
        {shown.map((r, i) => (
          <li
            key={r.id}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-opacity ${active == null || active === i ? '' : 'opacity-50'}`}
          >
            <span className="size-2.5 rounded-sm" style={{ background: color(r.id) }} aria-hidden />
            <span className="flex-1 text-left text-muted">{r.label}</span>
            <span className="font-medium tabular-nums">{whole(r.hours)}h</span>
            <span className="w-10 text-right text-xs tabular-nums text-faint">{total ? Math.round((r.hours / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function age(from: Date, today: Date) {
  const months =
    (today.getFullYear() - from.getFullYear()) * 12 + today.getMonth() - from.getMonth() - (today.getDate() < from.getDate() ? 1 : 0)
  if (months < 1) {
    const days = Math.max(0, Math.round((+today - +from) / 86400000))
    return `${days} ${days === 1 ? 'day' : 'days'}`
  }
  const y = Math.floor(months / 12)
  const m = months % 12
  return [y && `${y} ${y === 1 ? 'yr' : 'yrs'}`, m && `${m} mo`].filter(Boolean).join(' ')
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

const PRIORITIES: { id: Priority | 'none'; label: string }[] = [
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
  { id: 'none', label: 'No priority' },
]
const SERVERS = new Set(['Plex', 'Jellyfin', 'Emby'])
/** Fewer finishes than this and a pace or a % change says more about chance than about you. */
const MIN_FINISHES = 3
/** A stacked bar's label gets its [start, end]; show the size, and nothing for an empty bar. */
const barLabel = (v: unknown) => {
  const n = Array.isArray(v) ? Number(v[1]) - Number(v[0]) : Number(v)
  return n ? String(Math.abs(n)) : ''
}

// ─── The page ──────────────────────────────────────────────────────────────────────────────────────────────
/** The type filter both Logbook tabs share: saved with the Stats settings, so a tab switch keeps it. */
export function useSharedKinds(): [Kind[], (kinds: Kind[]) => void] {
  const [kinds, setKinds] = useState<Kind[]>(() => loadPrefs().kinds)
  return [
    kinds,
    (k) => {
      setKinds(k)
      savePrefs({ ...loadPrefs(), kinds: k })
    },
  ]
}

/** `embedded`: shown as the Logbook page's Stats tab, which gives the page its title and heading. */
export function Stats({ embedded = false }: { embedded?: boolean } = {}) {
  usePageTitle(embedded ? 'Logbook: Stats' : 'Stats')
  const { allItems, isLoading, isSample } = useItems()
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs)
  const [customizing, setCustomizing] = useState(false)
  const customizeBtn = useRef<HTMLButtonElement>(null)
  const closeCustomize = () => {
    setCustomizing(false)
    customizeBtn.current?.focus()
  }
  const [scrub, setScrub] = useState<Bucket | null>(null)
  const setPrefs = (p: Partial<Prefs>) =>
    setPrefsState((old) => {
      const n = { ...old, ...p }
      savePrefs(n)
      return n
    })
  const styleOf = (id: CardId, d: Style) => prefs.styles[id] ?? d
  const setStyle = (id: CardId) => (s: Style) => setPrefs({ styles: { ...prefs.styles, [id]: s } })
  const show = (id: CardId) => !prefs.hidden.includes(id)
  const kinds = KINDS.filter((k) => prefs.kinds.includes(k.id))
  const kindSet = useMemo(() => new Set(prefs.kinds), [prefs.kinds])

  const today = useMemo(() => new Date(), [])
  const hiddenImports = useMemo(() => allItems.filter((i) => kindSet.has(i.title.mediaType) && addedAsDone(i)).length, [allItems, kindSet])
  const all = useMemo(() => allItems.filter((i) => kindSet.has(i.title.mediaType)), [allItems, kindSet])
  const ev = useMemo(() => events(all), [all])
  const earliest = useMemo(() => {
    let e = today
    for (const x of [...ev.adds, ...ev.finishes]) if (x.at < e) e = x.at
    return e
  }, [ev, today])
  const { start, unit } = useMemo(() => rangeStart(prefs.range, today, earliest), [prefs.range, today, earliest])
  const inRange = <T extends { at: Date }>(xs: T[]) => xs.filter((x) => x.at >= start && x.at <= today)
  const finishes = useMemo(() => inRange(ev.finishes), [ev, start]) // eslint-disable-line react-hooks/exhaustive-deps
  const adds = useMemo(() => inRange(ev.adds), [ev, start]) // eslint-disable-line react-hooks/exhaustive-deps
  const data = useMemo(() => buckets(start, today, unit, finishes, adds), [start, today, unit, finishes, adds])

  // The same length of time just before, for "vs before" on Finished (none for All time).
  const priorFinished = useMemo(() => {
    if (prefs.range === 'all') return null
    const from = new Date(+start - (+today - +start))
    return ev.finishes.filter((f) => f.at >= from && f.at < start).length
  }, [ev, start, today, prefs.range])

  const totals = useMemo(() => {
    const byKind = Object.fromEntries(KINDS.map((k) => [k.id, { done: 0, hours: 0 }])) as Record<Kind, { done: number; hours: number }>
    let hours = 0
    for (const f of finishes) {
      byKind[f.kind].done++
      byKind[f.kind].hours += f.hours
      hours += f.hours
    }
    // The total is the sum of the rounded parts, so the headline and the Time spent card agree to the hour.
    for (const k of KINDS) byKind[k.id].hours = Math.round(byKind[k.id].hours)
    hours = KINDS.reduce((sum, k) => sum + byKind[k.id].hours, 0)
    return { finished: finishes.length, added: adds.length, hours, byKind }
  }, [finishes, adds])

  const waiting = useMemo(() => all.filter(isWaiting), [all])
  const waitingHours = useMemo(() => Math.round(waiting.reduce((s, i) => s + hoursOf(i, false), 0)), [waiting])
  const days = Math.max(1, Math.round((+today - +start) / 86400000) + 1)
  const weeklyHours = (totals.hours / days) * 7
  const weeksToClear = weeklyHours > 0 && totals.finished >= MIN_FINISHES ? waitingHours / weeklyHours : null

  // How big the list was over the range: worked back from today's size (there's no history of every
  // status change, so titles dropped or archived along the way make this approximate).
  const flowData = useMemo(() => {
    let size = waiting.length - data.reduce((s, b) => s + b.added - b.finished, 0)
    return data.map((b) => ({ ...b, backlog: Math.max(0, (size += b.added - b.finished)) }))
  }, [data, waiting.length])

  const priority = useMemo(
    () =>
      PRIORITIES.map((p) => {
        // Titles added already finished never waited, so they'd inflate "% finished" and pull the typical wait to 0.
        // Archived titles count: finishing something and then archiving it shouldn't make its priority look worse.
        const items = all.filter((i) => !addedAsDone(i) && (i.priority ?? 'none') === p.id)
        const done = items.filter((i) => i.progress === 'completed')
        const waits = done.flatMap((i) =>
          i.addedAt && i.completedAt ? [(+new Date(i.completedAt) - +new Date(i.addedAt)) / 86400000] : [],
        )
        const m = median(waits)
        return {
          label: p.label,
          total: items.length,
          finished: done.length,
          done: items.length ? Math.round((done.length / items.length) * 100) : 0,
          median: m == null ? null : Math.max(0, Math.round(m)),
        }
      }).filter((p) => p.total > 0),
    [all],
  )

  const hasScreen = kindSet.has('movie') || kindSet.has('tv')
  const sources = useMemo(() => {
    const map = new Map<string, { label: string; watched: number; waiting: number }>()
    const row = (label: string) => map.get(label) ?? map.set(label, { label, watched: 0, waiting: 0 }).get(label)!
    const screen = (i: UserItem) => i.title.mediaType === 'movie' || i.title.mediaType === 'tv'
    for (const f of finishes) if (screen(f.item)) for (const v of f.item.availableVia ?? []) row(v).watched++
    let unavailable = 0
    for (const i of waiting) {
      if (!screen(i)) continue
      if (i.available === false) unavailable++
      for (const v of i.availableVia ?? []) row(v).waiting++
    }
    const rows = [...map.values()].sort((a, b) => b.watched + b.waiting - (a.watched + a.waiting)).slice(0, 7)
    if (unavailable) rows.push({ label: 'Not available', watched: 0, waiting: unavailable })
    return rows
  }, [finishes, waiting])
  // A paid service with nothing watched in the range but titles waiting: worth a look.
  const idle = sources.find((s) => s.label !== 'Not available' && !SERVERS.has(s.label) && s.watched === 0 && s.waiting > 0)

  const ratings = useMemo(
    () =>
      kinds.map((k) => {
        const items = all.filter((i) => i.title.mediaType === k.id)
        return {
          label: k.label,
          liked: items.filter((i) => i.verdict === 'liked').length,
          disliked: -items.filter((i) => i.verdict === 'disliked').length,
          dropped: items.filter((i) => i.progress === 'dropped').length,
        }
      }),
    [all, kinds],
  )
  const anyRatings = ratings.some((r) => r.liked || r.disliked || r.dropped)

  const oldest = useMemo(
    () =>
      waiting
        .filter((i) => i.addedAt)
        .sort((a, b) => +new Date(a.addedAt!) - +new Date(b.addedAt!))
        .slice(0, 5),
    [waiting],
  )

  const kindSeries = kinds.map((k) => ({ key: k.id, label: k.label, color: color(k.id) }))
  const rangeLabel = RANGES.find((r) => r.id === prefs.range)!.label
  const flowStyle = styleOf('flow', 'bar') === 'line' ? 'line' : 'bar'
  const flowView = prefs.flowView
  const heat = useMemo(() => heatCells(ev.finishes, today), [ev, today])

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-5">
        <div>
          {!embedded && <h1 className="text-2xl font-semibold tracking-tight text-fg">Stats</h1>}
          <p className="text-sm text-muted">What you’ve finished, what’s waiting, and whether the list is shrinking.</p>
        </div>
        {/* The filters, the four headline tiles and the first charts, where each will be. */}
        <Loading label="Loading your stats" className="space-y-5">
          <div className="flex flex-wrap gap-3">
            <Bone className="h-11 w-72 max-w-full rounded-md sm:h-9" />
            <Bone className="h-11 w-56 max-w-full rounded-md sm:h-9" />
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {['w-16', 'w-20', 'w-14', 'w-24'].map((w, i) => (
              <div key={i} className="rounded-lg border border-line bg-surface p-4">
                <BoneText w={w} />
                <div className="mt-1 flex h-9 items-center">
                  <Bone className="h-5 w-16 rounded-full" />
                </div>
                <BoneText size="xs" w="w-3/4" className="mt-1" />
              </div>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {['h-72 lg:col-span-2', 'h-64', 'h-64'].map((c, i) => (
              <div key={i} className={`rounded-lg border border-line bg-surface p-4 ${c}`}>
                <BoneText size="base" w="w-40" />
                <BoneText size="xs" w="w-56 max-w-full" className="mt-1" />
              </div>
            ))}
          </div>
        </Loading>
      </div>
    )
  }

  if (!allItems.length) {
    return (
      <div className="mx-auto max-w-6xl space-y-5">
        {!embedded && <h1 className="text-2xl font-semibold tracking-tight text-fg">Stats</h1>}
        <p className="max-w-xl rounded-lg border border-dashed border-line px-4 py-6 text-sm text-muted">
          Add a few titles and mark what you finish, and this page shows how your list is moving.{' '}
          <Link to="/search" className="text-fg underline underline-offset-2">
            Find something to add
          </Link>
        </p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {!embedded && <h1 className="text-2xl font-semibold tracking-tight text-fg">Stats</h1>}
          <p className="text-sm text-muted">
            What you’ve finished, what’s waiting, and whether the list is shrinking.
            {isSample && <span className="text-faint"> Sample library.</span>}
          </p>
        </div>
        <button
          ref={customizeBtn}
          type="button"
          onClick={() => setCustomizing((v) => !v)}
          aria-expanded={customizing}
          aria-controls="stats-customize"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && customizing) closeCustomize()
          }}
          className={`flex h-11 items-center gap-2 rounded-md border px-3 text-sm sm:h-9 ${customizing ? 'border-accent text-fg' : 'border-line text-fg hover:border-accent'}`}
        >
          <SlidersHorizontal className="size-4" /> Customize
        </button>
      </div>

      {/* Filters: one row, scoping everything below. */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Short labels on phones, so all five fit without scrolling. */}
        <Segmented
          label="Time range"
          value={prefs.range}
          onChange={(range) => setPrefs({ range })}
          options={RANGES.map((r) => ({
            id: r.id,
            title: r.label,
            label: (
              <>
                <span className="sm:hidden">{r.short}</span>
                <span className="hidden sm:inline">{r.label}</span>
              </>
            ),
          }))}
        />
        <KindChips value={prefs.kinds} onChange={(kinds) => setPrefs({ kinds })} />
      </div>

      {customizing && (
        // Under its button (right-aligned); Escape or × closes it and puts focus back on Customize.
        <div
          id="stats-customize"
          role="region"
          aria-label="Customize"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              closeCustomize()
            }
          }}
          className="ml-auto max-w-xl rounded-lg border border-line bg-surface p-4"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-fg">Show on this page</p>
            <button
              type="button"
              onClick={closeCustomize}
              aria-label="Close"
              title="Close"
              className="-m-2 flex size-11 items-center justify-center rounded-md text-muted hover:text-fg sm:size-9"
            >
              <X className="size-4" />
            </button>
          </div>
          <ul className="grid gap-1 sm:grid-cols-2">
            {CARDS.map((c) => {
              const visible = show(c.id)
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setPrefs({ hidden: visible ? [...prefs.hidden, c.id] : prefs.hidden.filter((h) => h !== c.id) })}
                    aria-pressed={visible}
                    className={`flex h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-raised sm:h-9 ${visible ? 'text-fg' : 'text-faint'}`}
                  >
                    {visible ? <Eye className="size-4" /> : <EyeOff className="size-4" />} {c.title}
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-faint">Remembered on this device.</p>
            <button
              type="button"
              onClick={() => {
                savePrefs(DEFAULTS)
                setPrefsState(DEFAULTS)
              }}
              className="hit text-sm text-muted underline-offset-2 hover:text-fg hover:underline"
            >
              Reset to defaults
            </button>
          </div>
        </div>
      )}

      {/* No finishes in the range: say so once, here, instead of in every card (those collapse below). */}
      {totals.finished === 0 && (
        <div className="flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-line px-4 py-3 text-sm text-muted">
          <p>
            {ev.finishes.length
              ? `Nothing finished in ${RANGE_PHRASE[prefs.range]}. Your earlier finishes are still counted under All time.`
              : 'Nothing finished yet. Mark what you watch, play or read as done, and these charts fill in.'}
          </p>
          {ev.finishes.length > 0 && prefs.range !== 'all' && (
            <button
              type="button"
              onClick={() => setPrefs({ range: 'all' })}
              className="h-11 shrink-0 rounded-md border border-line px-3 text-fg hover:border-accent sm:h-9"
            >
              See all time
            </button>
          )}
        </div>
      )}

      {/* Headline numbers: they roll to new values when the range or types change. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            label: 'Finished',
            value: totals.finished,
            format: whole,
            note:
              kinds
                .filter((k) => totals.byKind[k.id].done)
                .map((k) => {
                  const n = totals.byKind[k.id].done
                  const l = mediaLabels[k.id]
                  return `${n} ${(n === 1 ? l.singular : l.plural).toLowerCase().replace('tv ', 'TV ')}`
                })
                .join(', ') || 'Nothing yet in this period',
            spark: 'finished' as const,
            sparkData: data,
            delta:
              priorFinished != null && priorFinished >= MIN_FINISHES && totals.finished !== priorFinished
                ? (totals.finished - priorFinished) / priorFinished
                : null,
          },
          {
            label: 'Time spent',
            value: totals.hours,
            format: (n: number) => `${whole(n)}h`,
            note: 'Estimated from runtimes and time to beat',
            spark: 'hours' as const,
            sparkData: data,
          },
          {
            label: 'Waiting',
            value: waiting.length,
            format: whole,
            // Plain counts, no colour: Stats sits beside History, and a growing list isn't a failing.
            note:
              totals.added || totals.finished
                ? `${totals.added} added, ${totals.finished} finished`
                : 'None added or finished in this period',
            spark: 'backlog' as const,
            sparkData: flowData,
            fit: true,
          },
          {
            label: 'Time to clear',
            value: weeksToClear ?? 0,
            format: (n: number) =>
              weeksToClear == null ? '—' : n >= 104 ? `~${Math.round(n / 52)} yrs` : `~${Math.max(1, Math.round(n))} wks`,
            note:
              weeksToClear == null
                ? `${whole(waitingHours)}h waiting. Finish a few more to estimate a pace`
                : `${whole(waitingHours)}h waiting, at your pace in this period`,
          },
        ].map((t) => (
          <div key={t.label} className="flex flex-col rounded-lg border border-line bg-surface p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm text-muted">{t.label}</p>
              {'delta' in t && t.delta != null && Number.isFinite(t.delta) && (
                <span
                  className={`flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-medium tabular-nums ${t.delta >= 0 ? 'bg-[color-mix(in_srgb,var(--color-good)_15%,transparent)] text-good' : 'bg-[color-mix(in_srgb,var(--color-bad)_15%,transparent)] text-bad'}`}
                  title="Compared with the same length of time before"
                >
                  {t.delta >= 0 ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
                  <span className="sr-only">{t.delta >= 0 ? 'Up' : 'Down'}</span>
                  {Math.abs(Math.round(t.delta * 100))}%
                </span>
              )}
            </div>
            <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums text-fg">
              <Rolling value={t.value} format={t.format} />
            </p>
            <p className={`mt-1 text-xs ${'tone' in t && t.tone ? t.tone : 'text-faint'}`}>{t.note}</p>
            {/* The trend line is for wide screens: on phones the tiles stay short, so the charts come sooner. */}
            {'spark' in t && t.spark && (
              <div className="mt-auto hidden sm:block">
                <Spark
                  data={t.sparkData!}
                  k={t.spark}
                  fit={'fit' in t && t.fit}
                  color={t.spark === 'backlog' ? 'var(--color-muted)' : DONE}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {show('flow') && (
          <Card
            wide
            title="Backlog in and out"
            scope={rangeLabel}
            description={
              flowView === 'size'
                ? 'How long your list was. Worked back from today, so it’s approximate.'
                : 'Titles added against titles finished.'
            }
            views={
              <Segmented
                label="Backlog view"
                value={flowView}
                onChange={(flowView) => {
                  setScrub(null)
                  setPrefs({ flowView })
                }}
                options={[
                  { id: 'flow', label: 'Added vs finished' },
                  { id: 'size', label: 'List size' },
                ]}
              />
            }
            styles={flowView === 'flow' ? ['bar', 'line'] : undefined}
            style={flowStyle}
            onStyle={setStyle('flow')}
            empty={
              flowView === 'flow'
                ? totals.added + totals.finished === 0
                  ? 'Nothing added or finished in this period.'
                  : null
                : waiting.length || totals.added + totals.finished
                  ? null
                  : 'Nothing on your list in this period.'
            }
            readout={
              <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted">
                {scrub && <span className="text-xs text-faint">{scrub.long}</span>}
                {flowView === 'size' ? (
                  <span>
                    <span className="text-2xl font-semibold tabular-nums text-fg">
                      <Rolling value={scrub ? (scrub.backlog ?? 0) : waiting.length} format={whole} />
                    </span>{' '}
                    waiting
                  </span>
                ) : (
                  <>
                    <span>
                      <span className="text-2xl font-semibold tabular-nums text-fg">
                        <Rolling value={scrub ? scrub.added : totals.added} format={whole} />
                      </span>{' '}
                      added
                    </span>
                    <span>
                      <span className="text-2xl font-semibold tabular-nums text-fg">
                        <Rolling value={scrub ? scrub.finished : totals.finished} format={whole} />
                      </span>{' '}
                      finished
                    </span>
                  </>
                )}
              </p>
            }
            table={
              <DataTable
                cols={[
                  { key: 'long', label: 'Period' },
                  { key: 'added', label: 'Added' },
                  { key: 'finished', label: 'Finished' },
                  { key: 'backlog', label: 'Waiting (approx.)' },
                ]}
                rows={flowData}
              />
            }
          >
            {flowView === 'size' ? (
              <>
                <Legend line items={[{ label: 'Waiting', color: 'var(--color-muted)' }]} />
                <TimeChart
                  label="Chart of how many titles were waiting over time."
                  data={flowData}
                  style="area"
                  onScrub={setScrub}
                  series={[{ key: 'backlog', label: 'waiting', color: 'var(--color-muted)' }]}
                />
              </>
            ) : (
              <>
                <Legend
                  line={flowStyle === 'line'}
                  items={[
                    { label: 'Added', color: 'var(--s-wait)' },
                    { label: 'Finished', color: DONE },
                  ]}
                />
                <TimeChart
                  label="Chart of titles added and finished per period."
                  data={data}
                  style={flowStyle}
                  onScrub={setScrub}
                  series={[
                    { key: 'added', label: 'added', color: 'var(--s-wait)' },
                    { key: 'finished', label: 'finished', color: DONE },
                  ]}
                />
              </>
            )}
          </Card>
        )}

        {show('activity') && (
          <Card
            wide
            title="Activity"
            scope="Last 12 months"
            description="Days you finished something. Tap or hover a day for the count."
            empty={heat.some((c) => c.n) ? null : 'Nothing finished in the last year yet.'}
            table={
              <DataTable
                cols={[
                  { key: 'long', label: 'Month' },
                  { key: 'finished', label: 'Finished' },
                  { key: 'days', label: 'Active days' },
                ]}
                rows={heatMonths(heat)}
              />
            }
          >
            <Heatmap cells={heat} />
          </Card>
        )}

        {show('byType') && totals.finished > 0 && (
          <Card
            title="Finished by type"
            scope={rangeLabel}
            description="What you got through, period by period."
            styles={['stack', 'bar', 'line']}
            style={styleOf('byType', 'stack')}
            onStyle={setStyle('byType')}
            table={
              <DataTable cols={[{ key: 'long', label: 'Period' }, ...kinds.map((k) => ({ key: k.id, label: k.label }))]} rows={data} />
            }
          >
            <Legend line={styleOf('byType', 'stack') === 'line'} items={kindSeries} />
            <TimeChart
              label="Chart of titles finished per period, by type."
              data={data}
              style={styleOf('byType', 'stack')}
              series={kindSeries}
            />
          </Card>
        )}

        {show('time') && totals.finished > 0 && (
          <Card
            title="Time spent"
            scope={rangeLabel}
            description="Estimated hours by type in this period."
            styles={['bar', 'donut']}
            style={styleOf('time', 'donut')}
            onStyle={setStyle('time')}
            table={
              <DataTable
                cols={[
                  { key: 'label', label: 'Type' },
                  { key: 'done', label: 'Finished' },
                  { key: 'hours', label: 'Hours' },
                ]}
                rows={kinds.map((k) => ({ label: k.label, ...totals.byKind[k.id] }))}
              />
            }
          >
            {styleOf('time', 'donut') === 'donut' ? (
              <Donut rows={kinds.map((k) => ({ id: k.id, label: k.label, hours: totals.byKind[k.id].hours }))} />
            ) : (
              <ul className="space-y-3">
                {kinds.map((k) => {
                  const h = totals.byKind[k.id].hours
                  const max = Math.max(1, ...kinds.map((x) => totals.byKind[x.id].hours))
                  return (
                    <li key={k.id} className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-3 text-sm">
                      <span className="text-muted">{k.label}</span>
                      <span className="h-2.5 rounded-full bg-raised">
                        <span
                          className="block h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
                          style={{ width: `${(h / max) * 100}%`, background: color(k.id) }}
                        />
                      </span>
                      <span className="text-right font-medium tabular-nums">{whole(h)}h</span>
                    </li>
                  )
                })}
              </ul>
            )}
            <p className="text-xs text-faint">
              Games use your Steam or GOG hours where linked. TV counts {EPISODE_MINUTES} minutes an episode, books {PAGES_PER_HOUR} pages
              an hour.
            </p>
          </Card>
        )}

        {show('priority') && (
          <Card
            title="Does priority pay off?"
            scope="All time"
            description="How much of each priority you’ve finished, and how long those usually waited."
            empty={priority.length ? null : 'Nothing here yet.'}
            table={
              <DataTable
                cols={[
                  { key: 'label', label: 'Priority' },
                  { key: 'finished', label: 'Finished' },
                  { key: 'total', label: 'Titles' },
                  { key: 'median', label: 'Typical wait (days)' },
                ]}
                rows={priority.map((p) => ({ ...p, median: p.median ?? '—' }))}
              />
            }
          >
            <ul className="space-y-4">
              {priority.map((p) => (
                <li key={p.label} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                    <span className="font-medium text-fg">{p.label}</span>
                    <span className="text-muted">
                      <span className="font-semibold tabular-nums text-fg">
                        {p.finished} of {p.total}
                      </span>{' '}
                      finished ({p.done}%)
                      {p.median != null && `, usually after ${p.median} ${p.median === 1 ? 'day' : 'days'}`}
                    </span>
                  </div>
                  <span className="block h-2.5 rounded-full bg-raised">
                    <span className="block h-full rounded-full" style={{ width: `${p.done}%`, background: DONE }} />
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {show('sources') && hasScreen && (
          <Card
            title="Where you watch"
            scope={rangeLabel}
            description="Movies and TV watched in this period against what’s still waiting, by where each is available now."
            empty={sources.length ? null : 'Connect your media server or streaming services in Settings to see where things are.'}
            table={
              <DataTable
                cols={[
                  { key: 'label', label: 'Where' },
                  { key: 'watched', label: 'Watched' },
                  { key: 'waiting', label: 'Waiting' },
                ]}
                rows={sources}
              />
            }
          >
            <Legend
              items={[
                { label: 'Watched', color: DONE },
                { label: 'Waiting', color: 'var(--s-wait)' },
              ]}
            />
            <div
              style={{ height: Math.max(120, sources.length * 40 + 24) }}
              role="img"
              aria-label="Bar chart of titles watched and waiting by where they're available. Use Show as table for the numbers."
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  {...noKeys}
                  data={sources}
                  layout="vertical"
                  margin={{ top: 0, right: 8, bottom: 0, left: 0 }}
                  barGap={2}
                  barCategoryGap="28%"
                >
                  <CartesianGrid horizontal={false} stroke="var(--s-grid)" />
                  <XAxis type="number" {...axis} allowDecimals={false} />
                  <YAxis type="category" dataKey="label" {...axis} width={112} />
                  <Tooltip
                    cursor={{ fill: 'var(--color-raised)', opacity: 0.6 }}
                    content={
                      <ChartTooltip
                        rows={[
                          { key: 'watched', label: 'watched', color: DONE },
                          { key: 'waiting', label: 'waiting', color: 'var(--s-wait)' },
                        ]}
                      />
                    }
                  />
                  <Bar dataKey="watched" fill={DONE} radius={[0, 4, 4, 0]} maxBarSize={12} {...anim} />
                  <Bar dataKey="waiting" fill="var(--s-wait)" radius={[0, 4, 4, 0]} maxBarSize={12} {...anim} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            {idle && (
              <p className="text-xs text-faint">
                {idle.label}: nothing watched in this period, {idle.waiting} waiting.
              </p>
            )}
            {!sources.some((s) => s.label !== 'Not available') && (
              <p className="text-xs text-faint">
                Connect your media server or streaming services in{' '}
                <Link to="/settings#connections" className="underline underline-offset-2 hover:text-fg">
                  Settings
                </Link>{' '}
                to see where things are.
              </p>
            )}
          </Card>
        )}

        {show('ratings') && (
          <Card
            title="Hits and misses"
            scope="All time"
            description="Liked against didn’t like, by type. Tap or hover a bar for dropped."
            empty={anyRatings ? null : 'Rate what you finish and it shows here.'}
            table={
              <DataTable
                cols={[
                  { key: 'label', label: 'Type' },
                  { key: 'liked', label: 'Liked' },
                  { key: 'disliked', label: 'Didn’t like' },
                  { key: 'dropped', label: 'Dropped' },
                ]}
                rows={ratings.map((r) => ({ ...r, disliked: -r.disliked }))}
              />
            }
          >
            <Legend
              items={[
                { label: 'Liked', color: 'var(--color-good)' },
                { label: 'Didn’t like', color: 'var(--color-bad)' },
              ]}
            />
            <div
              style={{ height: Math.max(120, ratings.length * 48 + 24) }}
              role="img"
              aria-label={`Bar chart of liked and didn’t-like titles by type: ${ratings.map((r) => `${r.label} ${r.liked} liked, ${-r.disliked} didn’t like, ${r.dropped} dropped`).join('; ')}.`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  {...noKeys}
                  data={ratings}
                  layout="vertical"
                  stackOffset="sign"
                  margin={{ top: 0, right: 40, bottom: 0, left: 0 }}
                  barCategoryGap="30%"
                >
                  <CartesianGrid horizontal={false} stroke="var(--s-grid)" />
                  <XAxis
                    type="number"
                    {...axis}
                    allowDecimals={false}
                    padding={{ left: 20 }}
                    tickFormatter={(v: number) => String(Math.abs(v))}
                  />
                  <YAxis type="category" dataKey="label" {...axis} width={64} />
                  <ReferenceLine x={0} stroke="var(--color-faint)" />
                  <Tooltip
                    cursor={{ fill: 'var(--color-raised)', opacity: 0.6 }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null
                      const r = payload[0].payload as (typeof ratings)[number]
                      return (
                        <div className="rounded-md border border-line bg-raised px-3 py-2 text-sm shadow-lg">
                          <p className="mb-1 text-xs text-muted">{r.label}</p>
                          <p>
                            <span className="font-semibold tabular-nums">{r.liked}</span> <span className="text-muted">liked</span>
                          </p>
                          <p>
                            <span className="font-semibold tabular-nums">{-r.disliked}</span>{' '}
                            <span className="text-muted">didn’t like</span>
                          </p>
                          <p>
                            <span className="font-semibold tabular-nums">{r.dropped}</span> <span className="text-muted">dropped</span>
                          </p>
                        </div>
                      )
                    }}
                  />
                  <Bar
                    dataKey="disliked"
                    stackId="r"
                    fill="var(--color-bad)"
                    radius={[4, 0, 0, 4]}
                    maxBarSize={18}
                    {...anim}
                    label={{ position: 'right', fill: 'var(--color-muted)', fontSize: 12, formatter: barLabel }}
                  />
                  <Bar
                    dataKey="liked"
                    stackId="r"
                    fill="var(--color-good)"
                    radius={[0, 4, 4, 0]}
                    maxBarSize={18}
                    {...anim}
                    label={{ position: 'right', fill: 'var(--color-muted)', fontSize: 12, formatter: barLabel }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        )}

        {show('oldest') && (
          <Card
            title="Waiting longest"
            scope="Right now"
            description="The oldest titles on your list. Still want them?"
            empty={oldest.length ? null : waiting.length ? 'These titles have no added date yet.' : 'Nothing waiting. Nice.'}
          >
            <ul className="-mx-2 divide-y divide-line">
              {oldest.map((i) => (
                <li key={i.id}>
                  <Link
                    to={`/title/${i.title.id}`}
                    className="flex items-center justify-between gap-3 rounded-md px-2 py-2.5 text-sm hover:bg-raised"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-fg">{i.title.title}</span>
                      <span className="text-xs text-muted">
                        {mediaLabels[i.title.mediaType].singular}
                        {i.priority && `, ${i.priority} priority`}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums text-muted">{age(new Date(i.addedAt!), today)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      {hiddenImports > 0 && (
        <p className="text-xs text-faint">
          {hiddenImports.toLocaleString()} {hiddenImports === 1 ? 'title was' : 'titles were'} added already finished (imports, or logged
          straight away). {hiddenImports === 1 ? 'It isn’t' : 'They aren’t'} counted as added or finished, so one import day doesn’t swamp
          the charts.
        </p>
      )}
      {prefs.hidden.length === CARDS.length && (
        <p className="text-sm text-muted">Every chart is hidden. Use Customize to bring some back.</p>
      )}
    </div>
  )
}
