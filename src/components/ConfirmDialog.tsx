// A small "are you sure?" box: a title, a line saying what will happen, the main answer, and optionally a second
// one. Close (X), Esc and a click outside all cancel. Mount it to ask; unmount it (onClose / an answer) to dismiss.
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Loader2, X } from 'lucide-react'

export function ConfirmDialog({
  title,
  children,
  confirmLabel = 'Confirm',
  onConfirm,
  other,
  onClose,
  busy = false,
  error = null,
}: {
  title: string
  children: ReactNode
  confirmLabel?: string
  onConfirm: () => void
  /** A second answer, shown under the main one. */
  other?: { label: string; onClick: () => void }
  onClose: () => void
  /** While the answer is being carried out: the button shows a spinner and can't be pressed twice. */
  busy?: boolean
  /** Why it didn't work, shown in the dialog (anything behind a modal can't be seen). */
  error?: string | null
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const d = ref.current
    // Where focus was (the tick, the status button): it goes back there when the dialog closes, not to the page.
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (d && !d.open) d.showModal()
    // The answer you came for is the main button: start there (showModal would pick Close, the first one).
    d?.querySelector<HTMLButtonElement>('[data-confirm]')?.focus()
    // Esc: handled as Close (the dialog is ours to remove, so it never closes itself natively).
    const cancel = (e: Event) => {
      e.preventDefault()
      close.current()
    }
    d?.addEventListener('cancel', cancel)
    return () => {
      d?.removeEventListener('cancel', cancel)
      // Closed first: while it's open as a modal, everything outside it is inert and can't take focus.
      if (d?.open) d.close()
      if (from?.isConnected) from.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // A click on the backdrop (the dialog element itself, outside the panel) closes it.
      onClick={(e) => e.target === ref.current && onClose()}
      className="pop-in m-auto w-[calc(100%-2rem)] max-w-xs rounded-xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/60"
    >
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="hit -mt-0.5 text-muted hover:text-fg">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-1 text-sm break-words text-muted">{children}</p>
        {error && (
          <p role="alert" className="mt-3 text-sm text-bad">
            {error}
          </p>
        )}
        <button
          type="button"
          data-confirm
          onClick={() => !busy && onConfirm()}
          aria-disabled={busy || undefined}
          className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-accent-fg transition-transform duration-150 hover:brightness-105 active:scale-[0.97] aria-disabled:opacity-60"
        >
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {confirmLabel}
        </button>
        {other && (
          <button
            type="button"
            onClick={other.onClick}
            className="mt-2 h-10 w-full rounded-md border border-line px-4 text-sm text-fg transition-transform duration-150 hover:bg-raised active:scale-[0.97]"
          >
            {other.label}
          </button>
        )}
      </div>
    </dialog>
  )
}
