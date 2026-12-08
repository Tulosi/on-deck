// Accounts an admin added come with a temporary password: until its owner chooses their own, every page shows this
// instead. The flag is cleared by the person themselves (their own profile row). Signing in with a password that no
// longer meets the rules (lib/password) sets the same flag, with the reason kept for this session (flagWeakPassword).
import { useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { plainError } from '../lib/errors'
import { passwordProblem } from '../lib/password'
import { PasswordStrength } from './PasswordStrength'

const inputClass =
  'h-11 w-full rounded-md border border-line bg-bg px-3 text-base text-fg outline-none placeholder:text-faint focus:border-accent sm:h-10 sm:text-sm'

export function useMustChangePassword() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['must-change-password', user?.id],
    enabled: !!user && !!supabase,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase!.from('profiles').select('must_change_password').eq('user_id', user!.id).maybeSingle()
      // Before the People migration (no such column) or offline: don't block anyone.
      if (error) return false
      return !!data?.must_change_password
    },
  })
}

/** Clears the flag after a new password is saved (here or on the reset page). */
export async function passwordChosen(userId: string) {
  sessionStorage.removeItem(WEAK_KEY)
  await supabase?.from('profiles').update({ must_change_password: false }).eq('user_id', userId)
}

/** Why the current password has to change, when it's not a temporary one (shown on the screen). */
const WEAK_KEY = 'ondeck.weakPassword'

/**
 * After signing in: if the password doesn't meet today's rules (shorter than the minimum, easy to guess, or in a
 * breach), ask for a new one before carrying on. Runs in the background so signing in isn't held up.
 */
export async function flagWeakPassword(userId: string, problem: string) {
  sessionStorage.setItem(WEAK_KEY, problem)
  await supabase?.from('profiles').update({ must_change_password: true }).eq('user_id', userId)
}

export function NewPasswordGate({ children }: { children: ReactNode }) {
  const { data: must } = useMustChangePassword()
  return must ? <ChooseNewPassword /> : children
}

function ChooseNewPassword() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [weak] = useState(() => sessionStorage.getItem(WEAK_KEY))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!supabase || !user) return
    if (password !== confirm) return setError('The two passwords don’t match.')
    setBusy(true)
    setError(null)
    const problem = await passwordProblem(password, [user.email ?? ''])
    if (problem) {
      setBusy(false)
      return setError(problem)
    }
    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      setBusy(false)
      return setError(plainError(error))
    }
    await passwordChosen(user.id)
    await queryClient.invalidateQueries({ queryKey: ['must-change-password'] })
    setBusy(false)
  }

  return (
    <div className="mx-auto mt-6 max-w-sm space-y-4 rounded-lg border border-line bg-surface p-6 md:mt-12">
      <div className="space-y-1">
        <h1 className="text-lg font-semibold tracking-tight text-fg">Choose a new password</h1>
        <p className="text-sm text-muted">
          {weak ? (
            <>
              Your password doesn’t meet On Deck’s rules any more. {weak} Choose a new one for{' '}
              <span className="text-fg">{user?.email}</span> to carry on.
            </>
          ) : (
            <>
              You signed in with a temporary password. Choose your own for <span className="text-fg">{user?.email}</span> to carry on.
            </>
          )}
        </p>
      </div>
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3">
        <label className="block space-y-1.5">
          <span className="text-xs text-muted">New password</span>
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
          <PasswordStrength password={password} userInputs={[user?.email ?? '']} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs text-muted">New password again</span>
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={inputClass}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-medium text-accent-fg hover:brightness-95 disabled:opacity-60 sm:h-10"
        >
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Save and carry on
        </button>
      </form>
    </div>
  )
}
