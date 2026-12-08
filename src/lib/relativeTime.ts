// "3 hours ago", "yesterday", "in 2 days": in the browser's language, for times shown in Admin.
const MINUTE = 60_000
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 24],
  ['day', 30],
  ['month', 12],
  ['year', Infinity],
]

export function ago(iso: string, now = Date.now()): string {
  let value = (Date.parse(iso) - now) / MINUTE
  if (Math.abs(value) < 1) return 'just now'
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  for (const [unit, size] of STEPS) {
    if (Math.abs(value) < size) return format.format(Math.round(value), unit)
    value /= size
  }
  return format.format(Math.round(value), 'year')
}
