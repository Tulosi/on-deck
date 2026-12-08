// Settings → Account: who you're signed in as, and changing your password. The current password is checked first
// (by signing in with it again), so someone at an unlocked browser can't change it; forgetting it sends the usual
// reset link instead.
import { useId, useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { useAuth, resetRedirectUrl } from '../lib/auth'
import { requestPasswordReset, supabase } from '../lib/supabase'
import { plainError } from '../lib/errors'
import { passwordProblem } from '../lib/password'
import { PasswordStrength } from '../components/PasswordStrength'
import { ROLE_NAMES, useRole } from '../lib/roles'
import { RowMessage, Section, buttonClass, inputClass, primaryButtonClass, type Note } from './settingsParts'

export function AccountSection() {
  const { user } = useAuth()
  const { role } = useRole()
  const email = user?.email ?? ''
  return (
    <Section id="account" title="Account">
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
        <dt className="text-muted">Email</dt>
        <dd className="truncate text-fg">{email}</dd>
        {role !== 'member' && (
          <>
            <dt className="text-muted">Role</dt>
            <dd className="text-fg">{ROLE_NAMES[role]}</dd>
          </>
        )}
      </dl>
      <PasswordChange email={email} />
    </Section>
  )
}

function PasswordChange({ email }: { email: string }) {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const [note, setNote] = useState<Note>(null)
  const ids = useId()

  const reset = () => {
    setCurrent('')
    setNext('')
    setAgain('')
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    setNote(null)
    if (!current) return setNote({ ok: false, text: 'Enter your current password.' })
    if (next !== again) return setNote({ ok: false, text: 'The two new passwords don’t match.' })
    if (next === current) return setNote({ ok: false, text: 'That’s your current password. Choose a different one.' })
    if (!supabase) return
    setBusy('save')
    try {
      const problem = await passwordProblem(next, [email])
      if (problem) {
        setNote({ ok: false, text: problem })
        return
      }
      const check = await supabase.auth.signInWithPassword({ email, password: current })
      if (check.error) {
        setNote({ ok: false, text: 'That isn’t your current password.' })
        return
      }
      const { error } = await supabase.auth.updateUser({ password: next })
      if (error) throw error
      reset()
      setOpen(false)
      setNote({ ok: true, text: 'Password changed. Use the new one next time you sign in.' })
    } catch (err) {
      setNote({ ok: false, text: plainError(err, 'Couldn’t change your password. Try again.') })
    } finally {
      setBusy(null)
    }
  }

  async function sendReset() {
    setNote(null)
    setBusy('reset')
    try {
      await requestPasswordReset(email, resetRedirectUrl())
      setNote({ ok: true, text: `A link to choose a new password is on its way to ${email}.` })
    } catch (err) {
      setNote({ ok: false, text: plainError(err, 'Couldn’t send the link. Try again.') })
    } finally {
      setBusy(null)
    }
  }

  if (!open)
    return (
      <div className="space-y-2 border-t border-line pt-4">
        <button
          type="button"
          onClick={() => {
            setNote(null)
            setOpen(true)
          }}
          className={buttonClass}
        >
          Change password
        </button>
        <RowMessage note={note} />
      </div>
    )

  return (
    <form onSubmit={(e) => void save(e)} noValidate className="max-w-sm space-y-3 border-t border-line pt-4">
      <h3 className="text-sm font-semibold text-fg">Change password</h3>
      {/* For password managers: which account this is. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <div className="space-y-1.5">
        <label htmlFor={`${ids}-current`} className="block text-xs text-muted">
          Current password
        </label>
        <input
          id={`${ids}-current`}
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          autoFocus
          className={`${inputClass} w-full`}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${ids}-next`} className="block text-xs text-muted">
          New password
        </label>
        <input
          id={`${ids}-next`}
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          aria-describedby={`${ids}-hint`}
          className={`${inputClass} w-full`}
        />
        <PasswordStrength id={`${ids}-hint`} password={next} userInputs={[email]} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${ids}-again`} className="block text-xs text-muted">
          New password again
        </label>
        <input
          id={`${ids}-again`}
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          className={`${inputClass} w-full`}
        />
      </div>
      <RowMessage note={note} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!!busy} className={primaryButtonClass}>
          {busy === 'save' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Change password
        </button>
        <button
          type="button"
          onClick={() => {
            reset()
            setNote(null)
            setOpen(false)
          }}
          className={buttonClass}
        >
          Cancel
        </button>
      </div>
      <button
        type="button"
        onClick={() => void sendReset()}
        disabled={!!busy}
        className="hit text-xs text-accent-ink hover:underline disabled:opacity-60"
      >
        {busy === 'reset' ? 'Sending…' : 'Forgot your current password? Email me a link instead'}
      </button>
    </form>
  )
}
