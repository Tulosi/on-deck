// Where an invite link lands (/join/:token): who invited you and their note, then name, email and password. The
// account is made on the server (the `join` function), which checks the invite again; then you're signed in.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { usePageTitle } from '../lib/usePageTitle'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { joinCall } from '../lib/adminApi'
import { plainError } from '../lib/errors'
import { passwordProblem } from '../lib/password'
import { PasswordStrength } from '../components/PasswordStrength'
import { Bone, Loading } from '../components/Skeleton'

const inputClass =
  'h-11 w-full rounded-md border border-line bg-bg px-3 text-base text-fg outline-none placeholder:text-faint focus:border-accent aria-invalid:border-bad sm:h-10 sm:text-sm'

type Check =
  | { state: 'pending'; inviter: string | null; note: string | null; email: string | null; name: string | null }
  | { state: 'expired' | 'used' | 'cancelled' | 'not_found' }

const GONE: Record<Exclude<Check['state'], 'pending'>, string> = {
  expired: 'This invite has expired. Ask the person who sent it for a new one.',
  used: 'This invite has been used already. If it was you, sign in.',
  cancelled: 'This invite was cancelled. Ask the person who sent it for a new one.',
  not_found: 'This invite link isn’t right. Check it was copied in full, or ask for a new one.',
}

export function Join() {
  usePageTitle('Join On Deck')
  const { token = '' } = useParams()
  const { user, loading } = useAuth()
  const check = useQuery({
    queryKey: ['invite', token],
    enabled: !!supabase && !!token,
    retry: 1,
    staleTime: Infinity,
    queryFn: () => joinCall<Check>('invite.check', { token }),
  })

  return (
    <div className="mx-auto mt-6 max-w-sm md:mt-12">
      <div className="space-y-6 rounded-lg border border-line bg-surface p-6">
        {!supabase ? (
          <p className="text-sm text-muted">Joining needs this On Deck’s server, which isn’t connected.</p>
        ) : loading || check.isPending ? (
          <Loading label="Checking the invite" className="space-y-3">
            <Bone className="h-6 w-40 rounded-md" />
            <Bone className="h-24 rounded-md" />
          </Loading>
        ) : check.error ? (
          <p className="text-sm text-bad">{plainError(check.error, 'Couldn’t check the invite. Reload the page to try again.')}</p>
        ) : check.data.state !== 'pending' ? (
          <div className="space-y-3">
            <h1 className="text-lg font-semibold tracking-tight text-fg">Can’t use this invite</h1>
            <p className="text-sm text-muted">{GONE[check.data.state]}</p>
            <Link to="/login" className="inline-block text-sm text-accent-ink hover:underline">
              Go to sign in
            </Link>
          </div>
        ) : user ? (
          <div className="space-y-3">
            <h1 className="text-lg font-semibold tracking-tight text-fg">You’re signed in already</h1>
            <p className="text-sm text-muted">
              You’re signed in as {user.email}. This invite is for a new account: sign out first to use it, or keep it for whoever it was
              meant for.
            </p>
            <Link to="/" className="inline-block text-sm text-accent-ink hover:underline">
              Go to On Deck
            </Link>
          </div>
        ) : (
          <JoinForm token={token} invite={check.data} />
        )}
      </div>
    </div>
  )
}

function JoinForm({ token, invite }: { token: string; invite: Extract<Check, { state: 'pending' }> }) {
  const navigate = useNavigate()
  const [name, setName] = useState(invite.name ?? '')
  const [email, setEmail] = useState(invite.email ?? '')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ field?: 'email' | 'password' | 'confirm'; text: string } | null>(null)
  const [made, setMade] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const address = (invite.email ?? email).trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return setProblem({ field: 'email', text: 'That doesn’t look like an email address.' })
    if (confirm !== password) return setProblem({ field: 'confirm', text: 'The two passwords don’t match.' })
    setBusy(true)
    setProblem(null)
    const weak = made ? null : await passwordProblem(password, [address, name])
    if (weak) {
      setBusy(false)
      return setProblem({ field: 'password', text: weak })
    }
    try {
      if (!made) {
        await joinCall('invite.accept', { token, name, email: address, password })
        setMade(true)
      }
      const { error } = await supabase!.auth.signInWithPassword({ email: address, password })
      if (error) throw error
      navigate('/welcome', { replace: true })
    } catch (err) {
      setProblem({
        text: plainError(
          err,
          made ? 'Your account is ready, but signing in didn’t work. Try again.' : 'Couldn’t make the account. Try again.',
        ),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
      <div className="space-y-2">
        <h1 className="text-lg font-semibold tracking-tight text-fg">Join On Deck</h1>
        <p className="text-sm text-muted">
          {invite.inviter ? `${invite.inviter} invited you` : 'You’ve been invited'} to keep track of what you’re watching, playing and
          reading here.
        </p>
        {invite.note && (
          <blockquote className="border-l-2 border-accent pl-3 text-sm text-pretty text-fg">
            {invite.note}
            {invite.inviter && <span className="mt-1 block text-xs text-faint">{invite.inviter}</span>}
          </blockquote>
        )}
      </div>

      <label className="block space-y-1.5">
        <span className="text-xs text-muted">Your name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" className={inputClass} />
      </label>

      <label className="block space-y-1.5">
        <span className="text-xs text-muted">Email</span>
        {invite.email ? (
          <p className="text-sm text-fg">
            {invite.email} <span className="text-xs text-faint">(this invite is for this address)</span>
          </p>
        ) : (
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={problem?.field === 'email' || undefined}
            className={inputClass}
          />
        )}
      </label>

      <label className="block space-y-1.5">
        <span className="flex items-center justify-between text-xs text-muted">
          Choose a password
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            aria-pressed={show}
            className="hit flex items-center gap-1 text-muted hover:text-fg"
          >
            {show ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            {show ? 'Hide' : 'Show'}
          </button>
        </span>
        <input
          type={show ? 'text' : 'password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          aria-invalid={problem?.field === 'password' || undefined}
          className={inputClass}
        />
        <PasswordStrength password={password} userInputs={[invite.email ?? email, name]} />
      </label>

      <label className="block space-y-1.5">
        <span className="text-xs text-muted">Password again</span>
        <input
          type={show ? 'text' : 'password'}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          aria-invalid={problem?.field === 'confirm' || undefined}
          className={inputClass}
        />
      </label>

      {problem && (
        <p role="alert" className="text-sm text-bad">
          {problem.text}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className={clsx(
          'flex h-11 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-accent-fg hover:brightness-105 disabled:opacity-60 sm:h-10',
        )}
      >
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {made ? 'Sign in' : 'Create account'}
      </button>
    </form>
  )
}
