// Forgiving title matching for filtering your own library as you type ("light no" → Light No Fire).
//
// A title matches when every word you typed finds a word in it, in any order:
//   - the start of a word ("lig" → Light), ignoring case, accents and punctuation ("pokemon" → Pokémon,
//     "spiderman" / "spider man" → Spider-Man, "&" = "and", "ii" = "2")
//   - or, only when nothing matches that way, a near miss: one slip in 4–7 letters, two from 8 ("ligth", "cyberpnk")
// A short query can also be the title's initials ("lnf" → Light No Fire, "gta" → Grand Theft Auto V).
// Near misses are a fallback (filterByTitle) so "fire" doesn't also bring up "Fine" when Light No Fire is there.

const ROMAN: Record<string, string> = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' }
const SMALL_WORDS = new Set(['the', 'a', 'an', 'of', 'and'])

/** Lower case, no accents or punctuation, "&" as "and", Roman numerals as digits: the words left. */
export function words(s: string): string[] {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => ROMAN[w] ?? w)
}

/** Edit distance (swapped neighbours count as one slip), stopping early once it's over `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev2: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1)
      cur.push(d)
      best = Math.min(best, d)
    }
    if (best > max) return max + 1
    prev2 = prev
    prev = cur
  }
  return prev[b.length]
}

const slips = (typed: string) => (typed.length >= 8 ? 2 : typed.length >= 4 ? 1 : 0)

/** Does one typed word find a word in the title (`near`: allowing a slip or two)? */
function wordMatches(typed: string, titleWords: string[], near: boolean): boolean {
  if (titleWords.some((w) => w.startsWith(typed))) return true
  const max = near ? slips(typed) : 0
  if (!max) return false
  // A near miss of the whole word, or of its start while you're still typing ("cyberpu" → cyberpunk).
  return titleWords.some(
    (w) => distance(typed, w, max) <= max || (w.length > typed.length && distance(typed, w.slice(0, typed.length), max) <= max),
  )
}

type Texts = (string | null | undefined)[]

/**
 * A matcher for one query, to run over many titles. Returns null for an empty query (everything matches).
 * `texts` are what to look in: the title first, then anything else worth finding it by (a book's authors).
 */
export function titleMatcher(query: string): ((texts: Texts, near?: boolean) => boolean) | null {
  const typed = words(query)
  if (!typed.length) return null
  const joined = typed.join('')
  return (texts, near = false) => {
    const all = texts.flatMap((t) => (t ? words(t) : []))
    if (!all.length) return false
    if (typed.every((t) => wordMatches(t, all, near))) return true
    const title = texts[0] ? words(texts[0]) : []
    // Typed without spaces where the title has them ("spiderman", "nomanssky").
    if (joined.length >= 4 && title.join('').includes(joined)) return true
    // Initials: "lnf" → Light No Fire; "lotr" → The Lord of the Rings (small words optional).
    if (typed.length === 1 && joined.length >= 2 && /^[a-z0-9]+$/.test(joined)) {
      const initials = (ws: string[]) => ws.map((w) => w[0]).join('')
      const forms = [
        initials(title),
        initials(/^(the|a|an)$/.test(title[0] ?? '') ? title.slice(1) : title),
        initials(title.filter((w) => !SMALL_WORDS.has(w))),
      ]
      if (forms.some((f) => f.startsWith(joined))) return true
    }
    return false
  }
}

/**
 * The items matching a query: exact matches (word starts, initials, no spaces) when there are any, otherwise near
 * misses. All items for an empty query.
 */
export function filterByTitle<T>(items: T[], query: string, texts: (item: T) => Texts): T[] {
  const match = titleMatcher(query)
  if (!match) return items
  const exact = items.filter((i) => match(texts(i)))
  return exact.length ? exact : items.filter((i) => match(texts(i), true))
}
