// Accounts an admin added come with a temporary password: until its owner chooses their own, every page shows this
// instead. Signing in with a password that no longer meets the rules (lib/password) raises the same flag, with the
// reason saved beside it (so every device says why). Only a real password change clears it: the database does that
// when the password changes (migration 20270117000000), and nobody can clear it through the API.
import { useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { useSignOut } from '../lib/signOut'
import { supabase } from '../lib/supabase'
import { plainError } from '../lib/errors'
import { passwordProblem } from '../lib/password'
import { PasswordField } from './PasswordField'

type Flag = { must: boolean; problem: string | null }

const KEY = 'must-change-password'

export function useMustChangePassword() {
  const { user } = useAuth()
  const q = useQuery({
    queryKey: [KEY, user?.id],
    enabled: !!user && !!supabase,
    queryFn: async (): Promise<Flag> => {
      const { data, error } = await supabase!
        .from('profiles')
        .select('must_change_password, password_problem')
        .eq('user_id', user!.id)
        .maybeSingle()
      // Before the migrations (no such columns) or offline: don't block anyone.
      if (error) return { must: false, problem: null }
      return { must: !!data?.must_change_password, problem: (data?.password_problem as string | null) ?? null }
    },
  })
  return { ...q, data: q.data?.must }
}

/** After a new password is saved anywhere: the database has cleared the flag, so read it again. */
export const passwordChosen = (queryClient: ReturnType<typeof useQueryClient>) => queryClient.invalidateQueries({ queryKey: [KEY] })

/**
 * After signing in: if the password doesn't meet today's rules (shorter than the minimum, easy to guess, or in a
 * breach), ask for a new one before carrying on. Runs in the background so signing in isn't held up.
 */
export async function flagWeakPassword(userId: string, problem: string) {
  const { error } = await supabase!.from('profiles').update({ must_change_password: true, password_problem: problem }).eq('user_id', userId)
  if (error) throw error
}

export function NewPasswordGate({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const flag = useMustChangePassword()
  // Signed in and not known yet: wait, rather than showing the page and then swapping it for this screen.
  if (user && flag.isPending) return null
  return flag.data ? <ChooseNewPassword /> : children
}

function ChooseNewPassword() {
  const { user } = useAuth()
  const signOut = useSignOut()
  const queryClient = useQueryClient()
  const flag = queryClient.getQueryData<Flag>([KEY, user?.id])
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ password?: string; confirm?: string; form?: string }>({})

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!supabase || !user) return
    if (password !== confirm) {
      setErrors({ confirm: 'The two passwords don’t match.' })
      return document.getElementById('gate-confirm')?.focus()
    }
    setBusy(true)
    setErrors({})
    const problem = await passwordProblem(password, [user.email ?? ''])
    if (problem) {
      setBusy(false)
      setErrors({ password: problem })
      return document.getElementById('gate-password')?.focus()
    }
    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      setBusy(false)
      return setErrors({ form: plainError(error) })
    }
    await passwordChosen(queryClient)
    setBusy(false)
  }

  return (
    <div className="mx-auto mt-6 max-w-sm space-y-4 rounded-lg border border-line bg-surface p-6 md:mt-12">
      <div className="space-y-1">
        <h1 className="text-lg font-semibold tracking-tight text-fg">Choose a new password</h1>
        <p className="text-sm break-words text-muted">
          {flag?.problem ? (
            <>
              Your password doesn’t meet On Deck’s rules any more. {flag.problem} Choose a new one for{' '}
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
        {/* For password managers: which account this is. */}
        <input type="email" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
        <PasswordField
          id="gate-password"
          label="New password"
          autoComplete="new-password"
          value={password}
          onChange={(v) => {
            setPassword(v)
            setErrors({})
          }}
          strength={[user?.email ?? '']}
          error={errors.password}
          show={show}
          onShow={() => setShow((v) => !v)}
        />
        <PasswordField
          id="gate-confirm"
          label="New password again"
          autoComplete="new-password"
          value={confirm}
          onChange={(v) => {
            setConfirm(v)
            setErrors((x) => ({ ...x, confirm: undefined }))
          }}
          error={errors.confirm}
          show={show}
        />
        {errors.form && (
          <p role="alert" className="text-sm text-bad">
            {errors.form}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-medium text-accent-fg transition-transform duration-150 hover:brightness-95 active:scale-[0.97] disabled:opacity-60 sm:h-10"
        >
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Save and carry on
        </button>
      </form>
      <p className="text-center text-xs text-muted">
        Not you?{' '}
        <button type="button" onClick={() => void signOut()} className="hit text-accent-ink hover:underline">
          Sign out
        </button>
      </p>
    </div>
  )
}
