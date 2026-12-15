// Where an invite link lands (/join/:token): who invited you and their note, then name, email and password. The
// account is made on the server (the `join` function), which checks the invite again; then you're signed in.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { Loader2 } from 'lucide-react'
import { usePageTitle } from '../lib/usePageTitle'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { joinCall } from '../lib/adminApi'
import { plainError } from '../lib/errors'
import { passwordProblem } from '../lib/password'
import { PasswordField, fieldInputClass } from '../components/PasswordField'
import { buttonClass } from './settingsParts'
import { useSignOut } from '../lib/signOut'
import { Bone, Loading } from '../components/Skeleton'
import { useNoIndex } from '../lib/useNoIndex'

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
  useNoIndex()
  const { token = '' } = useParams()
  const { user, loading } = useAuth()
  const signOut = useSignOut()
  // Set once this page has made the account and is signing in: the "signed in already" view isn't for this.
  const [joining, setJoining] = useState(false)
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
        ) : loading || check.isPending || (joining && user) ? (
          <Loading label="Checking the invite" className="space-y-3">
            <Bone className="h-6 w-40 rounded-md" />
            <Bone className="h-24 rounded-md" />
          </Loading>
        ) : check.error ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-bad">
              {plainError(check.error, 'Couldn’t check the invite.')}
            </p>
            <button type="button" onClick={() => void check.refetch()} disabled={check.isFetching} className={buttonClass}>
              {check.isFetching && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Try again
            </button>
          </div>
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
            <p className="text-sm break-words text-muted">
              You’re signed in as {user.email}. This invite is for a new account: sign out to use it here, or keep it for whoever it was
              meant for.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void signOut()} className={buttonClass}>
                Sign out and use this invite
              </button>
              <Link to="/" className="hit text-sm text-accent-ink hover:underline">
                Go to On Deck
              </Link>
            </div>
          </div>
        ) : (
          <JoinForm token={token} invite={check.data} onJoining={() => setJoining(true)} />
        )}
      </div>
    </div>
  )
}

function JoinForm({ token, invite, onJoining }: { token: string; invite: Extract<Check, { state: 'pending' }>; onJoining: () => void }) {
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
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setProblem({ field: 'email', text: 'That doesn’t look like an email address.' })
      return document.getElementById('join-email')?.focus()
    }
    if (confirm !== password) {
      setProblem({ field: 'confirm', text: 'The two passwords don’t match.' })
      return document.getElementById('join-confirm')?.focus()
    }
    setBusy(true)
    setProblem(null)
    const weak = made ? null : await passwordProblem(password, [address, name])
    if (weak) {
      setBusy(false)
      setProblem({ field: 'password', text: weak })
      return document.getElementById('join-password')?.focus()
    }
    try {
      if (!made) {
        await joinCall('invite.accept', { token, name, email: address, password })
        setMade(true)
      }
      onJoining()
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
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" className={fieldInputClass} />
      </label>

      {invite.email ? (
        <div className="space-y-1.5">
          <p className="text-xs text-muted">Email</p>
          <p className="text-sm break-words text-fg">
            {invite.email} <span className="text-xs text-faint">(this invite is for this address)</span>
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          <label htmlFor="join-email" className="block text-xs text-muted">
            Email
          </label>
          <input
            id="join-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={problem?.field === 'email' || undefined}
            aria-describedby={problem?.field === 'email' ? 'join-email-error' : undefined}
            className={fieldInputClass}
          />
          {problem?.field === 'email' && (
            <p id="join-email-error" className="text-xs text-bad">
              {problem.text}
            </p>
          )}
        </div>
      )}
      {invite.email && <input type="email" name="username" autoComplete="username" value={invite.email} readOnly hidden />}

      <PasswordField
        id="join-password"
        label="Choose a password"
        autoComplete="new-password"
        value={password}
        onChange={(v) => {
          setPassword(v)
          if (problem?.field === 'password') setProblem(null)
        }}
        strength={[invite.email ?? email, name]}
        error={problem?.field === 'password' ? problem.text : null}
        show={show}
        onShow={() => setShow((v) => !v)}
      />
      <PasswordField
        id="join-confirm"
        label="Password again"
        autoComplete="new-password"
        value={confirm}
        onChange={(v) => {
          setConfirm(v)
          if (problem?.field === 'confirm') setProblem(null)
        }}
        error={problem?.field === 'confirm' ? problem.text : null}
        show={show}
      />

      {problem && !problem.field && (
        <p role="alert" className="text-sm text-bad">
          {problem.text}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className={clsx(
          'flex h-11 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-accent-fg transition-transform duration-150 hover:brightness-105 active:scale-[0.97] disabled:opacity-60 sm:h-10',
        )}
      >
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {made ? 'Sign in' : 'Create account'}
      </button>
    </form>
  )
}
