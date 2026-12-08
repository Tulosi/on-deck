// One password field for every form that asks for one: a real <label> on the input, the Show button beside it (not
// inside the label, where it would take the label's name), and the strength line and any error tied to the input with
// aria-describedby, so they're read with the field rather than as part of its name.
import { useId, type Ref } from 'react'
import clsx from 'clsx'
import { Eye, EyeOff } from 'lucide-react'
import { PasswordStrength } from './PasswordStrength'

export const fieldInputClass =
  'h-11 w-full rounded-md border border-line bg-bg px-3 text-base text-fg outline-none placeholder:text-faint focus:border-accent aria-invalid:border-bad sm:h-10 sm:text-sm'

export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  error,
  strength,
  show,
  onShow,
  id,
  inputRef,
  autoFocus,
  onBlur,
  aside,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  autoComplete: 'current-password' | 'new-password'
  error?: string | null
  /** Show the strength meter, with these (email, name) counting against the password. */
  strength?: string[]
  /** The Show toggle, when the form has one (one toggle can show several fields). */
  show?: boolean
  onShow?: () => void
  id?: string
  inputRef?: Ref<HTMLInputElement>
  autoFocus?: boolean
  onBlur?: () => void
  /** Beside the label, e.g. "Forgot password?". */
  aside?: React.ReactNode
}) {
  const auto = useId()
  const fieldId = id ?? `${auto}-field`
  const hintId = `${fieldId}-hint`
  const errorId = `${fieldId}-error`
  const described = [strength ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={fieldId} className="text-xs text-muted">
          {label}
        </label>
        {aside}
      </div>
      <div className="relative">
        <input
          ref={inputRef}
          id={fieldId}
          type={show ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          autoFocus={autoFocus}
          aria-invalid={!!error || undefined}
          aria-describedby={described}
          className={clsx(fieldInputClass, onShow && 'pr-11')}
        />
        {onShow && (
          <button
            type="button"
            onClick={onShow}
            aria-label="Show password"
            aria-pressed={!!show}
            title={show ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-md text-muted hover:text-fg"
          >
            {show ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          </button>
        )}
      </div>
      {strength && <PasswordStrength id={hintId} password={value} userInputs={strength} />}
      {error && (
        <p id={errorId} role="alert" className="text-xs text-bad">
          {error}
        </p>
      )}
    </div>
  )
}
