// Layout pieces shared by the Settings page and its sections.
import { useId, type ReactNode } from 'react'

// Phones: 44px tall controls and 16px text in fields (smaller text makes iOS zoom in on focus). From sm: compact.
export const inputClass =
  'h-11 rounded-md border border-field bg-bg px-3 text-base text-fg outline-none placeholder:text-faint focus:border-accent sm:h-9 sm:text-sm'
export const buttonClass =
  'flex h-11 items-center gap-2 rounded-md border border-line px-3 text-sm text-fg hover:border-accent disabled:opacity-60 sm:h-9'
export const primaryButtonClass =
  'flex h-11 items-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg hover:brightness-95 disabled:opacity-60 sm:h-9'
/** Disconnect and the like: quieter than Change, so the two don't look like equals. */
export const quietButtonClass =
  'flex h-11 items-center gap-2 rounded-md px-2 text-sm text-muted hover:text-bad disabled:opacity-60 sm:h-9'
/** Typing hints for address fields (no capitals, autocorrect or spellcheck on host names). */
export const urlInputProps = {
  type: 'text',
  inputMode: 'url',
  autoComplete: 'off',
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
} as const

export function Section({
  title,
  description,
  sub,
  bare,
  id,
  children,
}: {
  title: string
  description?: string
  /** A part of a larger card: no card of its own, a rule above it instead. */
  sub?: boolean
  /** A top-level section whose parts are cards of their own (Connections): heading only, no card around them. */
  bare?: boolean
  /** Anchor for the links at the top and for /settings#… links. */
  id?: string
  children: ReactNode
}) {
  const Heading = sub ? 'h3' : 'h2'
  return (
    <section
      id={id}
      tabIndex={-1}
      className={
        sub
          ? 'scroll-mt-20 space-y-3 border-t border-line pt-5 outline-none first:border-t-0 first:pt-0'
          : bare
            ? 'scroll-mt-20 space-y-3 outline-none'
            : 'scroll-mt-20 space-y-4 rounded-lg border border-line bg-surface p-4 outline-none sm:p-5'
      }
    >
      <div>
        <Heading className={sub ? 'text-sm font-semibold text-fg' : 'text-lg font-semibold tracking-tight text-fg'}>{title}</Heading>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {children}
    </section>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
}) {
  const hintId = useId()
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={hint ? hintId : undefined}
        className="mt-1 size-4 shrink-0 accent-[var(--color-accent)]"
      />
      <span>
        <span className="block text-sm text-fg">{label}</span>
        {hint && (
          <span id={hintId} className="block text-xs text-muted">
            {hint}
          </span>
        )}
      </span>
    </label>
  )
}

/** Placeholder while a row loads: about the height of what replaces it, so nothing jumps. */
export function LoadingRow({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="h-11 w-48 max-w-full animate-pulse rounded-md bg-raised sm:h-9">
      <span className="sr-only">{label}…</span>
    </div>
  )
}

export type Note = { ok: boolean; text: string } | null

/**
 * A row's result line, right under the control that caused it. Always rendered (empty when there's nothing to
 * say) so screen readers announce what appears in it.
 */
export function RowMessage({ id, note }: { id?: string; note: Note }) {
  return (
    <p id={id} role={note && !note.ok ? 'alert' : 'status'} className={`text-sm empty:hidden ${note?.ok ? 'text-good' : 'text-bad'}`}>
      {note?.text ?? ''}
    </p>
  )
}

/**
 * One connected service (Plex, Jellyfin, Steam): a titled box. Pieces that belong to it (its server, its Seerr)
 * are ServerRows inside, so a Seerr reads as part of the server it requests for.
 */
export function ServerBox({ id, title, description, children }: { id?: string; title: string; description?: string; children: ReactNode }) {
  const headingId = useId()
  return (
    <section id={id} tabIndex={-1} aria-labelledby={headingId} className="scroll-mt-20 overflow-hidden rounded-lg border border-line bg-surface outline-none">
      <div className="bg-raised px-4 py-3">
        <h3 id={headingId} className="text-base font-semibold text-fg">
          {title}
        </h3>
        {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
      </div>
      <div className="divide-y divide-line">{children}</div>
    </section>
  )
}

/**
 * A labelled row in a ServerBox: label on the left from sm up, above the content on phones. `off` replaces the
 * content with a one-line reason (e.g. Seerr before its server is connected) instead of showing dead controls.
 */
export function ServerRow({
  label,
  note,
  off,
  children,
}: {
  label: string
  /** Small text under the label (e.g. "Seerr · optional"). */
  note?: string
  /** Why the row can't be used yet. */
  off?: string
  children?: ReactNode
}) {
  return (
    <div className="grid gap-2 px-4 py-3.5 sm:grid-cols-[7.5rem_1fr] sm:gap-4">
      <div>
        <p className={`text-sm font-semibold sm:pt-2 ${off ? 'text-muted' : 'text-fg'}`}>{label}</p>
        {note && <p className="text-xs text-faint">{note}</p>}
      </div>
      <div className="min-w-0 space-y-2">{off ? <p className="text-sm text-muted sm:pt-2">{off}</p> : children}</div>
    </div>
  )
}

/** "✓ Connected to <server>" with the account and details on a smaller line underneath. */
export function ConnectedTo({ name, details }: { name: string; details?: string }) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-sm font-medium text-good sm:min-h-9">
        <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
        <span className="min-w-0 break-words">Connected to {name}</span>
      </p>
      {details && <p className="pl-5.5 text-xs break-words text-muted sm:-mt-1.5">{details}</p>}
    </div>
  )
}

/** The buttons under a row's status line: always on their own line, in the same place in every row. */
export function RowActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>
}
