// A "⋯" button that opens a short menu of actions: for the controls a phone's header has no room to show.
// Behaves as a proper menu: focus moves to the first item, the arrow keys move, Esc or a click outside closes it and
// returns focus to the button. Rows are 44px tall.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { MoreHorizontal } from 'lucide-react'
import clsx from 'clsx'

export type MenuItem = {
  key: string
  label: string
  icon: ReactNode
  /** Shown at the right, quietly (a count). */
  note?: string
  /** Makes the row a link instead of a button. */
  to?: string
  onSelect?: () => void
}

export function OverflowMenu({ label, items, className }: { label: string; items: MenuItem[]; className?: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus()
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close(true)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      rows[(at + 1) % rows.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      rows[(at - 1 + rows.length) % rows.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      rows[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      rows[rows.length - 1]?.focus()
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  const row = 'flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-fg hover:bg-raised focus-visible:bg-raised'
  return (
    <div ref={root} onKeyDown={onKeyDown} className={clsx('relative', className)}>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'hit grid size-9 shrink-0 place-items-center rounded-md border text-muted hover:border-accent hover:text-fg',
          open ? 'border-accent bg-raised text-fg' : 'border-line',
        )}
      >
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <div
          id={id}
          role="menu"
          aria-label={label}
          className="pop-in absolute top-full right-0 z-30 mt-1.5 w-60 rounded-lg border border-line bg-surface p-1 shadow-2xl"
        >
          {items.map((it) =>
            it.to ? (
              <Link key={it.key} to={it.to} role="menuitem" tabIndex={-1} onClick={() => close(false)} className={row}>
                {it.icon}
                {it.label}
              </Link>
            ) : (
              <button
                key={it.key}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  close(true)
                  it.onSelect?.()
                }}
                className={row}
              >
                {it.icon}
                {it.label}
                {it.note && <span className="ml-auto text-xs text-faint tabular-nums">{it.note}</span>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  )
}
