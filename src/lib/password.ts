// The rules for a new password, the same everywhere one is chosen (sign-up, joining, reset, the temporary-password
// screen, Change password). In the spirit of NIST SP 800-63B: long (8 at least, 14 or more recommended), no rules
// about which kinds of character, and not guessable or known from a breach. The server checks the length too (Supabase's minimum, and the join and admin
// functions), so this is the friendly front of it, not the only lock.
import type { ZxcvbnFactory, ZxcvbnResult } from '@zxcvbn-ts/core'

export const PASSWORD_MIN = 8
/** What the hint suggests: shorter (but strong) passwords are accepted with a nudge. */
export const PASSWORD_RECOMMENDED = 14
/** bcrypt, which Supabase stores passwords with, reads only the first 72 bytes. */
export const PASSWORD_MAX = 72

/** zxcvbn's score, 0 (guessed at once) to 4 (very hard). 2 and up is accepted: only the obvious ones (common words, patterns, "password1") are turned away. */
export const STRONG_ENOUGH = 2

/** Strong, not just accepted: zxcvbn's top score (guessed in about 10 billion tries or more) is common even at 12 characters or fewer, so strong also needs the recommended length and a trillion guesses. */
export const STRONG_GUESSES_LOG10 = 12

export type Rating = { bars: 1 | 2 | 3 | 4; band: 'weak' | 'fair' | 'good' | 'strong' }

/**
 * How a password rates once it is long enough, for the bar and its words (kept together so they never disagree):
 * 1 bar, weak: obvious, turned away; 2, fair: accepted but easy to guess; 3, good; 4, strong: top score, the
 * recommended length and about a trillion guesses.
 */
export function rateStrength(score: number, guessesLog10: number, length: number): Rating {
  if (score < STRONG_ENOUGH) return { bars: 1, band: 'weak' }
  if (score === STRONG_ENOUGH) return { bars: 2, band: 'fair' }
  if (score === 4 && length >= PASSWORD_RECOMMENDED && guessesLog10 >= STRONG_GUESSES_LOG10) return { bars: 4, band: 'strong' }
  return { bars: 3, band: 'good' }
}

let checker: Promise<ZxcvbnFactory> | null = null

/** The strength checker with its word lists (~1 MB), loaded the first time a password screen needs it. */
function loadChecker(): Promise<ZxcvbnFactory> {
  checker ??= Promise.all([import('@zxcvbn-ts/core'), import('@zxcvbn-ts/language-common'), import('@zxcvbn-ts/language-en')]).then(
    ([core, common, en]) =>
      new core.ZxcvbnFactory({
        translations: en.translations,
        graphs: common.adjacencyGraphs,
        dictionary: { ...common.dictionary, ...en.dictionary },
      }),
  )
  return checker
}

/** Starts loading the checker early (when a password field appears), so the first keystroke isn't kept waiting. */
export const preloadPasswordChecker = () => void loadChecker().catch(() => undefined)

/** How guessable a password is. `userInputs`: the email, name and the like, which count against it. */
export async function strengthOf(password: string, userInputs: string[] = []): Promise<ZxcvbnResult> {
  const z = await loadChecker()
  return z.check(
    password,
    userInputs.flatMap((s) => [s, ...s.split(/[@.\s_-]+/)]).filter((s) => s.length > 2),
  )
}

const bytes = (s: string) => new TextEncoder().encode(s).length

/**
 * Whether the password is in Have I Been Pwned's list of breached passwords. Only the first 5 characters of its SHA-1
 * hash leave the device (k-anonymity); the list of matching hashes comes back and is compared here. Null when the
 * check couldn't be made (offline): a breach check that can't run doesn't stop anyone.
 */
export async function breached(password: string): Promise<boolean | null> {
  try {
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(password))
    const hex = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
    // A slow answer counts as no answer: saving a password never waits more than a few seconds on it.
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hex.slice(0, 5)}`, {
      headers: { 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(4000),
    })
    if (!res.ok) return null
    const rest = hex.slice(5)
    return (await res.text()).split('\n').some((line) => {
      const [suffix, count] = line.trim().split(':')
      return suffix === rest && Number(count) > 0
    })
  } catch {
    return null
  }
}

/** The quick checks, as you type: length only. */
export function lengthProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`
  if (bytes(password) > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`
  return null
}

/** Everything, before saving: length, then how guessable, then the breach list. Null when it's fine. */
export async function passwordProblem(password: string, userInputs: string[] = []): Promise<string | null> {
  const short = lengthProblem(password)
  if (short) return short
  // Both at once: the breach check is a network call, so it starts while the strength is worked out.
  const [s, leaked] = await Promise.all([strengthOf(password, userInputs).catch(() => null), breached(password)])
  if (s && s.score < STRONG_ENOUGH) return `Too easy to guess. ${guessHint(s)}`
  if (leaked) return 'This password has appeared in a data breach, so it’s on attackers’ lists. Choose another.'
  return null
}

/** zxcvbn's own warning or first suggestion, or a general one. */
export function guessHint(s: ZxcvbnResult): string {
  return (s.feedback.warning || s.feedback.suggestions[0] || 'Add a few more words that don’t go together.').trim()
}

const CHECKED_KEY = 'ondeck.passwordChecked'
/** Bump when the rules above change, so everyone's password is looked at once more on their next sign-in. */
const RULES_VERSION = '2026-12-08'

/**
 * Whether this sign-in should look at the password against the full rules (strength and breach list, which load
 * the ~1 MB checker and make a network call). Once per account per device per version of the rules; Supabase's own
 * weak-password report and the length rule are still checked on every sign-in.
 */
export function shouldCheckOnSignIn(userId: string): boolean {
  try {
    const done = JSON.parse(localStorage.getItem(CHECKED_KEY) ?? '{}') as Record<string, string>
    return done[userId] !== RULES_VERSION
  } catch {
    return true
  }
}

export function markCheckedOnSignIn(userId: string) {
  try {
    const done = JSON.parse(localStorage.getItem(CHECKED_KEY) ?? '{}') as Record<string, string>
    localStorage.setItem(CHECKED_KEY, JSON.stringify({ ...done, [userId]: RULES_VERSION }))
  } catch {
    // remembering is optional
  }
}
