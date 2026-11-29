// Layout pieces shared by the Settings page and its sections.
import { type ReactNode } from 'react'

export const inputClass =
  'h-9 rounded-md border border-line bg-bg px-3 text-sm text-fg outline-none placeholder:text-faint focus:border-accent'
export const buttonClass =
  'flex h-9 items-center gap-2 rounded-md border border-line px-3 text-sm text-fg hover:border-accent disabled:opacity-60'
export const primaryButtonClass =
  'flex h-9 items-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg hover:brightness-95 disabled:opacity-60'

export function Section({
  title,
  description,
  sub,
  id,
  children,
}: {
  title: string
  description?: string
  /** A part of a larger card (Connections): no card of its own, a rule above it instead. */
  sub?: boolean
  /** Anchor for the links at the top and for /settings#… links. */
  id?: string
  children: ReactNode
}) {
  const Heading = sub ? 'h3' : 'h2'
  return (
    <section
      id={id}
      className={
        sub
          ? 'scroll-mt-20 space-y-3 border-t border-line pt-5 first:border-t-0 first:pt-0'
          : 'scroll-mt-20 space-y-4 rounded-lg border border-line bg-surface p-4 sm:p-5'
      }
    >
      <div>
        {/* Three levels: card title (lg), part of a card (sm semibold), and small muted group labels inside. */}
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
  hint: string
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-4 shrink-0 accent-[var(--color-accent)]"
      />
      <span>
        <span className="block text-sm text-fg">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </label>
  )
}

/**
 * One connected service inside the Connections card (Plex, Jellyfin, Steam): a titled box. Pieces that belong
 * to it (its server, its Seerr) are ServerRows inside, so a Seerr reads as part of the server it requests for.
 */
export function ServerBox({ id, title, description, children }: { id?: string; title: string; description: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 overflow-hidden rounded-lg border border-line" aria-label={title}>
      <div className="bg-raised px-4 py-3">
        <h3 className="text-base font-semibold text-fg">{title}</h3>
        <p className="mt-0.5 text-sm text-muted">{description}</p>
      </div>
      <div className="divide-y divide-line">{children}</div>
    </section>
  )
}

/**
 * A labelled row in a ServerBox. Label on the left from small tablets up, above the controls on phones.
 * `disabled` greys the whole row (e.g. Seerr before its server is connected) and says why in `disabledHint`.
 */
export function ServerRow({
  label,
  note,
  disabled,
  disabledHint,
  children,
}: {
  label: string
  /** Small text under the label (e.g. "Seerr · optional"). */
  note?: string
  disabled?: boolean
  disabledHint?: string
  children: ReactNode
}) {
  return (
    <div className="grid gap-2 px-4 py-3.5 sm:grid-cols-[7.5rem_1fr] sm:gap-4">
      <div className={disabled ? 'opacity-50' : undefined}>
        <p className="text-sm font-semibold text-fg sm:pt-2">{label}</p>
        {note && <p className="text-xs text-faint">{note}</p>}
      </div>
      <div className="min-w-0 space-y-2">
        <fieldset disabled={disabled} className={disabled ? 'space-y-2 opacity-50' : 'space-y-2'}>
          {children}
        </fieldset>
        {disabled && disabledHint && <p className="text-xs text-muted">{disabledHint}</p>}
      </div>
    </div>
  )
}

/** "✓ Connected to <server>" with the account and details on a smaller line underneath. */
export function ConnectedTo({ name, details }: { name: string; details?: string }) {
  return (
    <span className="mr-1 flex min-w-0 flex-col">
      <span className="flex items-center gap-1.5 text-sm font-medium text-good">
        <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
        <span className="min-w-0 break-words">Connected to {name}</span>
      </span>
      {details && <span className="pl-5.5 text-xs break-words text-muted">{details}</span>}
    </span>
  )
}
