// Under a new-password field: a four-part bar and one line saying what's still needed. It replaces the "At least
// N characters" hint, so give it the id the field's aria-describedby points at. The breach check runs on save
// (lib/password), not here: it's a network call.
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import {
  PASSWORD_MIN,
  PASSWORD_RECOMMENDED,
  STRONG_ENOUGH,
  guessHint,
  lengthProblem,
  preloadPasswordChecker,
  strengthOf,
} from '../lib/password'

type Read = { password: string; score: number; text: string }

/** What screen readers hear: the verdict only, and only when it changes (not the hint on every pause in typing). */
const bandOf = (r: Read | null, short: boolean) =>
  short || !r
    ? null
    : r.score < STRONG_ENOUGH
      ? 'Too easy to guess'
      : r.score === 4 && r.password.length >= PASSWORD_RECOMMENDED
        ? 'Strong'
        : 'Good'

export function PasswordStrength({ id, password, userInputs = [] }: { id?: string; password: string; userInputs?: string[] }) {
  const [result, setResult] = useState<Read | null>(null)
  const [band, setBand] = useState<string | null>(null)
  const inputs = userInputs.join('\n')

  useEffect(preloadPasswordChecker, [])

  useEffect(() => {
    if (!password || lengthProblem(password)) return
    let live = true
    // A short pause, so it isn't worked out on every keystroke.
    const t = setTimeout(() => {
      strengthOf(password, inputs ? inputs.split('\n') : [])
        .then((s) => {
          if (!live) return
          setResult({
            password,
            score: s.score,
            text:
              s.score < STRONG_ENOUGH
                ? `Too easy to guess. ${guessHint(s)}`
                : password.length < PASSWORD_RECOMMENDED
                  ? `Good. ${PASSWORD_RECOMMENDED} or more characters is better.`
                  : s.score === 4
                    ? 'Strong.'
                    : 'Good.',
          })
        })
        .catch(() => undefined)
    }, 150)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [password, inputs])

  // Only a result for the password as it is now counts: an edit never shows the last one's verdict.
  const read = result?.password === password ? result : null
  const length = password.length
  const short = length > 0 && length < PASSWORD_MIN
  const nextBand = bandOf(read, short)
  // Keep the last verdict while the next is worked out, so the live region doesn't blank and repeat itself.
  if (nextBand !== band && (nextBand || !length || short)) setBand(nextBand)

  // Short passwords fill the first part as they grow, in a neutral colour (not finished isn't wrong); past the
  // minimum the bar shows the strength score.
  const filled = !length ? 0 : short ? Math.max(1, Math.floor((length / PASSWORD_MIN) * 2)) : read ? Math.max(1, read.score) : 2
  const tone = short || !read ? 'bg-faint' : read.score < STRONG_ENOUGH ? 'bg-bad' : 'bg-good'
  const text = !length
    ? `At least ${PASSWORD_MIN} characters; ${PASSWORD_RECOMMENDED} or more is better. A few unrelated words is easy to remember and hard to guess.`
    : short
      ? `${length} of ${PASSWORD_MIN} characters.`
      : (lengthProblem(password) ?? read?.text ?? 'Checking…')

  return (
    <div className="space-y-1.5">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={clsx('h-1 flex-1 rounded-full transition-colors duration-200', n <= filled ? tone : 'bg-line')} />
        ))}
      </div>
      <p id={id} className={clsx('text-xs', read && read.score >= STRONG_ENOUGH && !short ? 'text-good' : 'text-faint')}>
        {text}
      </p>
      <span className="sr-only" aria-live="polite">
        {band}
      </span>
    </div>
  )
}
