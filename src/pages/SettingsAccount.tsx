// Settings → Account: who you're signed in as, and changing your password. The current password is checked first
// (by signing in with it again, before the slower checks on the new one), so someone at an unlocked browser can't change it; forgetting it sends the usual
// reset link instead.
import { useId, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuth, resetRedirectUrl } from '../lib/auth'
import { requestPasswordReset, supabase } from '../lib/supabase'
import { plainError } from '../lib/errors'
import { passwordProblem } from '../lib/password'
import { PasswordField } from '../components/PasswordField'
import { passwordChosen } from '../components/NewPasswordGate'
import { ROLE_NAMES, useRole } from '../lib/roles'
import { RowMessage, Section, buttonClass, primaryButtonClass, type Note } from './settingsParts'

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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-4 text-sm">
        <Link to="/welcome?restart=1" className="hit text-accent-ink hover:underline">
          Run the setup guide again
        </Link>
        <span className="text-xs text-faint">What you track is kept; the rest starts over.</span>
      </div>
    </Section>
  )
}

type Field = 'current' | 'next' | 'again'

function PasswordChange({ email }: { email: string }) {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const [note, setNote] = useState<Note>(null)
  // A problem with one field shows under that field; anything else under the buttons.
  const [fieldError, setFieldError] = useState<{ field: Field; text: string } | null>(null)
  const ids = useId()
  const opener = useRef<HTMLButtonElement>(null)
  const queryClient = useQueryClient()

  const reset = () => {
    setCurrent('')
    setNext('')
    setAgain('')
    setFieldError(null)
  }
  const fail = (field: Field, text: string) => {
    setFieldError({ field, text })
    document.getElementById(`${ids}-${field}`)?.focus()
  }
  const close = () => {
    reset()
    setOpen(false)
    // Back to the button that opened the form, which is drawn again in its place.
    requestAnimationFrame(() => opener.current?.focus())
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    setNote(null)
    setFieldError(null)
    if (!current) return fail('current', 'Enter your current password.')
    if (next !== again) return fail('again', 'The two new passwords don’t match.')
    if (next === current) return fail('next', 'That’s your current password. Choose a different one.')
    if (!supabase) return
    setBusy('save')
    try {
      // The current password first (quick, and the likeliest mistake), then the new one's strength and breach checks.
      const check = await supabase.auth.signInWithPassword({ email, password: current })
      if (check.error) {
        if (check.error.code === 'invalid_credentials') return fail('current', 'That isn’t your current password.')
        throw check.error
      }
      const problem = await passwordProblem(next, [email])
      if (problem) return fail('next', problem)
      const { error } = await supabase.auth.updateUser({ password: next })
      if (error) throw error
      await passwordChosen(queryClient)
      close()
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
          ref={opener}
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

  const errorFor = (f: Field) => (fieldError?.field === f ? fieldError.text : null)
  return (
    <form onSubmit={(e) => void save(e)} noValidate className="max-w-sm space-y-3 border-t border-line pt-4">
      <h3 className="text-sm font-semibold text-fg">Change password</h3>
      {/* For password managers: which account this is. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <PasswordField
        id={`${ids}-current`}
        label="Current password"
        autoComplete="current-password"
        value={current}
        onChange={(v) => {
          setCurrent(v)
          if (fieldError?.field === 'current') setFieldError(null)
        }}
        error={errorFor('current')}
        autoFocus
      />
      <PasswordField
        id={`${ids}-next`}
        label="New password"
        autoComplete="new-password"
        value={next}
        onChange={(v) => {
          setNext(v)
          if (fieldError?.field === 'next') setFieldError(null)
        }}
        strength={[email]}
        error={errorFor('next')}
        show={show}
        onShow={() => setShow((v) => !v)}
      />
      <PasswordField
        id={`${ids}-again`}
        label="New password again"
        autoComplete="new-password"
        value={again}
        onChange={(v) => {
          setAgain(v)
          if (fieldError?.field === 'again') setFieldError(null)
        }}
        error={errorFor('again')}
        show={show}
      />
      <RowMessage note={note} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!!busy} className={primaryButtonClass}>
          {busy === 'save' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Change password
        </button>
        <button
          type="button"
          onClick={() => {
            setNote(null)
            close()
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
