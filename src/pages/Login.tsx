import { useEffect, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { usePageTitle } from '../lib/usePageTitle'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { resetRedirectUrl, useAuth } from '../lib/auth'
import { data as backend } from '../lib/data'
import { plainError } from '../lib/errors'
import { lengthProblem, markCheckedOnSignIn, passwordProblem, shouldCheckOnSignIn } from '../lib/password'
import { PasswordStrength } from '../components/PasswordStrength'
import { flagWeakPassword } from '../components/NewPasswordGate'
import { joinCall, useSignupMode } from '../lib/adminApi'

type Mode = 'sign-in' | 'sign-up' | 'forgot'
type Problems = { email?: string; password?: string; confirm?: string }

const inputClass =
  'h-11 w-full rounded-md border border-line bg-bg px-3 text-sm sm:h-10 text-fg outline-none placeholder:text-faint focus:border-accent aria-invalid:border-bad'

export function Login() {
  const queryClient = useQueryClient()
  const { user, loading } = useAuth()
  // ?mode=sign-up opens on Create account (the sample library's welcome card links there).
  const [params] = useSearchParams()
  const [chosen, setMode] = useState<Mode>(params.get('mode') === 'sign-up' ? 'sign-up' : 'sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // Create account asks for the new password twice, so a typo can't lock you out of an account you just made.
  const [confirm, setConfirm] = useState('')
  // One eye button shows both password fields at once (as Google's sign-up does), to check what you typed.
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Field problems, shown under each field in the app's words (instead of the browser's popups).
  const [fieldErrors, setFieldErrors] = useState<Problems>({})

  // Create account only shows while this On Deck takes new accounts without an invite (Admin → Users). Until that's
  // known the form waits (no Sign in header that turns into the switch); if it can't be found out, sign-in still works.
  const signup = useSignupMode()
  // Self-host: a brand-new server has no accounts, and the first one made is the owner's.
  const [firstRun, setFirstRun] = useState(false)
  useEffect(() => {
    void backend?.auth.needsSetup?.().then(setFirstRun, () => undefined)
  }, [])
  const canCreate = firstRun || signup.data === 'open'
  const modeKnown = firstRun || !signup.isPending
  const mode: Mode = firstRun ? 'sign-up' : chosen === 'sign-up' && !canCreate ? 'sign-in' : chosen
  const signUpRefused =
    chosen === 'sign-up' && modeKnown && !canCreate
      ? signup.data === 'closed'
        ? 'This On Deck isn’t taking new accounts.'
        : signup.data === 'invite_only'
          ? 'New accounts here are by invite only. Ask the person who runs this On Deck for an invite link.'
          : null
      : null
  usePageTitle(mode === 'sign-up' ? 'Create account' : 'Sign in')
  // The account was made but signing in afterwards failed: don't make it again, just sign in.
  const [made, setMade] = useState(false)

  if (!loading && user) return <Navigate to="/" replace />

  function switchMode(next: Mode) {
    setMode(next)
    setError(null)
    setNotice(null)
    setFieldErrors({})
  }

  /** What's wrong with the fields, if anything. The password rules (lib/password) are only for new passwords. */
  function check(): Problems {
    const problems: Problems = {}
    const trimmed = email.trim()
    if (!trimmed) problems.email = 'Enter your email address.'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) problems.email = 'That doesn’t look like an email address.'
    if (mode !== 'forgot') {
      if (!password) problems.password = mode === 'sign-up' ? 'Choose a password.' : 'Enter your password.'
      else if (mode === 'sign-up') problems.password = lengthProblem(password) ?? undefined
    }
    if (mode === 'sign-up' && !problems.password) {
      if (!confirm) problems.confirm = 'Enter your password again.'
      else if (confirm !== password) problems.confirm = 'The two passwords don’t match.'
    }
    return problems
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!backend) return
    const problems = check()
    setFieldErrors(problems)
    if (problems.email || problems.password || problems.confirm) {
      document.getElementById(problems.email ? 'email' : problems.password ? 'password' : 'confirm-password')?.focus()
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    // A new password: how guessable it is, and the breach list (slower, so only once the quick checks pass).
    if (mode === 'sign-up') {
      const problem = await passwordProblem(password, [email])
      if (problem) {
        setBusy(false)
        setFieldErrors({ password: problem })
        document.getElementById('password')?.focus()
        return
      }
    }
    try {
      if (mode === 'sign-in') {
        const signedIn = await backend!.auth.signIn(email, password)
        // A password from before today's rules: ask for a new one (in the background; signing in carries on).
        // The full check (strength and breach list) once per device per version of the rules; Supabase's own report
        // and the length rule every time.
        const userId = signedIn.userId
        void (async () => {
          const full = shouldCheckOnSignIn(userId)
          const problem =
            (signedIn.weakPasswordReasons.includes('pwned') && 'It has appeared in a data breach.') ||
            lengthProblem(password) ||
            (full ? await passwordProblem(password, [email]).catch(() => null) : null)
          if (full) markCheckedOnSignIn(userId)
          if (!problem) return
          await flagWeakPassword(userId, problem)
          await queryClient.invalidateQueries({ queryKey: ['must-change-password'] })
        })().catch(() => undefined)
      } else if (mode === 'forgot') {
        await backend!.auth.requestPasswordReset(email, resetRedirectUrl())
        // Same message whether or not the address has an account, so it can't be used to probe for users.
        setNotice(`If ${email} has an On Deck account, a reset link is on its way.`)
      } else {
        // Accounts are made on the server, which checks sign-up is still open.
        if (firstRun) {
          await backend!.auth.setup!(email, password)
          return
        }
        if (!made) {
          await joinCall('signup.create', { email, password })
          setMade(true)
        }
        try {
          await backend!.auth.signIn(email, password)
        } catch {
          // The account exists now: carry on as a sign-in with the same details.
          setMode('sign-in')
          setNotice('Your account is made. Signing in didn’t work just now; press Sign in to try again.')
          return
        }
      }
    } catch (err) {
      setError(plainError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto mt-6 max-w-sm md:mt-12">
      {/* One line on what this is, for anyone arriving here first. */}
      {mode !== 'forgot' && (
        <p className="mb-4 text-center text-sm text-pretty text-muted">
          Keep track of the movies, shows, games and books you’re watching, playing and reading.
        </p>
      )}
      <div className="space-y-6 rounded-lg border border-line bg-surface p-6">
        {/* The logo is in the top bar already; the heading is for screen readers. */}
        {mode !== 'forgot' && <h1 className="sr-only">{mode === 'sign-up' ? 'Create an On Deck account' : 'Sign in to On Deck'}</h1>}

        {!backend ? (
          <p className="text-sm text-muted">Sign-in needs Supabase. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.local.</p>
        ) : (
          <>
            {mode === 'forgot' ? (
              <div className="space-y-1">
                <h1 className="text-lg font-semibold tracking-tight text-fg">Reset your password</h1>
                <p className="text-sm text-muted">
                  {backend?.auth.resetByAdmin
                    ? 'This On Deck doesn’t send email. Ask the person who runs it for a reset link.'
                    : 'We’ll email you a link to set a new one.'}
                </p>
              </div>
            ) : !modeKnown ? (
              // The switch's height, held while sign-up is looked up, so nothing jumps when it arrives.
              <div className="h-11 sm:h-[2.375rem]" aria-hidden="true" />
            ) : !canCreate || firstRun ? (
              <div className="space-y-1">
                <p className="text-lg font-semibold tracking-tight text-fg" aria-hidden={!firstRun}>
                  {firstRun ? 'Create the owner account' : 'Sign in'}
                </p>
                {firstRun && (
                  <p className="text-sm text-muted">
                    This On Deck has no accounts yet. The first one is the owner’s, and can invite everyone else.
                  </p>
                )}
              </div>
            ) : (
              // A two-way switch: screen readers hear which one is picked, not just see the shading.
              <div
                role="radiogroup"
                aria-label="Sign in or create an account"
                className="flex gap-1 rounded-lg border border-line bg-bg p-1"
              >
                {(['sign-in', 'sign-up'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => switchMode(m)}
                    className={clsx(
                      'flex-1 rounded-md py-3 text-sm transition-colors sm:py-1.5',
                      mode === m ? 'bg-raised text-fg' : 'text-muted hover:text-fg',
                    )}
                  >
                    {m === 'sign-in' ? 'Sign in' : 'Create account'}
                  </button>
                ))}
              </div>
            )}

            {signUpRefused && !notice && (
              <p role="status" className="text-sm text-muted">
                {signUpRefused}
              </p>
            )}

            {!(mode === 'forgot' && backend.auth.resetByAdmin) && (
              <form onSubmit={submit} noValidate className="space-y-3">
                <label className="block space-y-1.5">
                  <span className="text-xs text-muted">Email</span>
                  <input
                    name="email"
                    id="email"
                    spellCheck={false}
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    aria-invalid={!!fieldErrors.email}
                    aria-describedby={fieldErrors.email ? 'email-error' : undefined}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      setFieldErrors((f) => ({ ...f, email: undefined }))
                    }}
                    className={inputClass}
                  />
                  {fieldErrors.email && (
                    <span id="email-error" className="block text-xs text-bad">
                      {fieldErrors.email}
                    </span>
                  )}
                </label>
                {mode !== 'forgot' && (
                  <div className="space-y-1.5">
                    <span className="flex items-baseline justify-between">
                      <label htmlFor="password" className="text-xs text-muted">
                        Password
                      </label>
                      {mode === 'sign-in' && (
                        <button type="button" onClick={() => switchMode('forgot')} className="hit text-xs text-accent-ink hover:underline">
                          Forgot password?
                        </button>
                      )}
                    </span>
                    <div className="relative">
                      <input
                        name="password"
                        id="password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
                        value={password}
                        aria-invalid={!!fieldErrors.password}
                        aria-describedby={fieldErrors.password ? 'password-error' : mode === 'sign-up' ? 'password-hint' : undefined}
                        onChange={(e) => {
                          setPassword(e.target.value)
                          setFieldErrors((f) => ({ ...f, password: undefined, confirm: undefined }))
                        }}
                        className={clsx(inputClass, 'pr-11')}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label="Show password"
                        aria-pressed={showPassword}
                        aria-controls={mode === 'sign-up' ? 'password confirm-password' : 'password'}
                        title={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-md text-muted hover:text-fg"
                      >
                        {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                      </button>
                    </div>
                    {fieldErrors.password ? (
                      <span id="password-error" className="block text-xs text-bad">
                        {fieldErrors.password}
                      </span>
                    ) : (
                      mode === 'sign-up' && <PasswordStrength id="password-hint" password={password} userInputs={[email]} />
                    )}
                  </div>
                )}
                {mode === 'sign-up' && (
                  <label className="block space-y-1.5">
                    <span className="text-xs text-muted">Confirm password</span>
                    <input
                      name="confirm-password"
                      id="confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      // new-password on both, so a password manager's suggested password fills both fields.
                      autoComplete="new-password"
                      value={confirm}
                      aria-invalid={!!fieldErrors.confirm}
                      aria-describedby={fieldErrors.confirm ? 'confirm-error' : undefined}
                      onChange={(e) => {
                        setConfirm(e.target.value)
                        setFieldErrors((f) => ({ ...f, confirm: undefined }))
                      }}
                      // Said as soon as you leave the field, not only on Create account.
                      onBlur={() => {
                        if (confirm && password && confirm !== password)
                          setFieldErrors((f) => ({ ...f, confirm: 'The two passwords don’t match.' }))
                      }}
                      className={inputClass}
                    />
                    {fieldErrors.confirm && (
                      <span id="confirm-error" className="block text-xs text-bad">
                        {fieldErrors.confirm}
                      </span>
                    )}
                  </label>
                )}

                {/* Announced by screen readers as soon as they appear. */}
                {error && (
                  <p role="alert" className="text-sm text-bad">
                    {error}
                  </p>
                )}
                {notice && (
                  <p role="status" className="text-sm text-good">
                    {notice}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-medium text-accent-fg transition-transform duration-150 hover:brightness-95 active:scale-[0.97] disabled:opacity-60 sm:h-10"
                >
                  {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  {mode === 'sign-in'
                    ? 'Sign in'
                    : mode === 'sign-up'
                      ? firstRun
                        ? 'Create owner account'
                        : 'Create account'
                      : 'Send reset link'}
                </button>
              </form>
            )}

            {mode === 'forgot' && (
              <button type="button" onClick={() => switchMode('sign-in')} className="hit text-sm text-muted hover:text-fg">
                ← Back to sign in
              </button>
            )}
          </>
        )}
      </div>
      <p className="mt-4 text-center">
        <Link to="/" className="hit text-sm text-muted hover:text-fg">
          Back to the sample library
        </Link>
      </p>
    </div>
  )
}
