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

type Read = { score: number; text: string }

export function PasswordStrength({ id, password, userInputs = [] }: { id?: string; password: string; userInputs?: string[] }) {
  const [read, setRead] = useState<Read | null>(null)
  const inputs = userInputs.join('\n')

  useEffect(preloadPasswordChecker, [])

  useEffect(() => {
    const short = lengthProblem(password)
    if (!password || short) return setRead(null)
    let live = true
    // A short pause, so it isn't worked out on every keystroke.
    const t = setTimeout(() => {
      strengthOf(password, inputs ? inputs.split('\n') : [])
        .then((s) => {
          if (!live) return
          setRead(
            s.score < STRONG_ENOUGH
              ? { score: s.score, text: `Too easy to guess. ${guessHint(s)}` }
              : password.length < PASSWORD_RECOMMENDED
                ? { score: Math.min(s.score, 3), text: `Good. ${PASSWORD_RECOMMENDED} or more characters is better.` }
                : { score: s.score, text: s.score === 4 ? 'Strong.' : 'Good.' },
          )
        })
        .catch(() => live && setRead(null))
    }, 150)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [password, inputs])

  const length = password.length
  const short = length > 0 && length < PASSWORD_MIN
  // Short passwords fill the first part as they grow; past the minimum the bar shows the strength score.
  const filled = !length ? 0 : short ? Math.max(1, Math.floor((length / PASSWORD_MIN) * 2)) : read ? Math.max(1, read.score) : 2
  const tone = short || (read && read.score < STRONG_ENOUGH) ? 'bg-bad' : read ? 'bg-good' : 'bg-faint'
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
      <p
        id={id}
        aria-live={short ? 'off' : 'polite'}
        className={clsx('text-xs', read && read.score >= STRONG_ENOUGH && !short ? 'text-good' : 'text-faint')}
      >
        {text}
      </p>
    </div>
  )
}
