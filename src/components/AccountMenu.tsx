// The top bar's account button: your initial, which opens a small menu with who you're signed in as, Settings,
// Admin (for roles that have it) and Sign out. A menu button (WAI-ARIA): arrow keys move between items, Escape or
// a click outside closes it and puts focus back on the button.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { LogOut, Settings, ShieldCheck } from 'lucide-react'
import clsx from 'clsx'
import { adminTabsFor, ROLE_NAMES, useRole } from '../lib/roles'

const item =
  'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-fg outline-none hover:bg-raised focus-visible:bg-raised'

export function AccountMenu({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  // Opened from the keyboard it appears at once; the pop-in is for a click.
  const [byKey, setByKey] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const { role } = useRole()
  const admin = adminTabsFor(role).length > 0

  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
  const close = (focusButton = true) => {
    setOpen(false)
    if (focusButton) button.current?.focus()
  }

  // A click anywhere else closes it (without taking focus from where the click went); so does Escape.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!menu.current?.contains(t) && !button.current?.contains(t)) close(false)
    }
    // Escape from anywhere (opened with the mouse, focus is still on the button).
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      close()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const openWith = (which: 'first' | 'last') => {
    setByKey(true)
    setOpen(true)
    requestAnimationFrame(() => {
      const all = items()
      ;(which === 'first' ? all[0] : all[all.length - 1])?.focus()
    })
  }

  const onMenuKey = (e: KeyboardEvent) => {
    const all = items()
    const at = all.indexOf(document.activeElement as HTMLElement)
    const go = (i: number) => {
      e.preventDefault()
      all[(i + all.length) % all.length]?.focus()
    }
    if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(all.length - 1)
    else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Tab') close(false)
  }

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Account: ${email}`}
        onClick={() => {
          if (open) return close(false)
          setByKey(false)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || ((e.key === 'Enter' || e.key === ' ') && !open)) {
            e.preventDefault()
            openWith('first')
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            openWith('last')
          }
        }}
        className={clsx(
          'hit ml-1 grid size-8 place-items-center rounded-full font-mono text-xs font-semibold text-accent-ink uppercase transition-[background-color,transform] duration-150 active:scale-95',
          open ? 'bg-line' : 'bg-raised hover:bg-line',
        )}
      >
        {email[0] ?? '?'}
      </button>
      {open && (
        <div
          ref={menu}
          id={id}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKey}
          className={clsx(
            !byKey && 'pop-in',
            'absolute top-full right-0 z-30 mt-2 w-64 origin-top-right rounded-lg border border-line bg-surface p-1.5 shadow-lg',
          )}
        >
          {/* Who you are: not an item, so the arrow keys pass over it. */}
          <div role="none" className="px-2.5 pt-1.5 pb-2">
            <p className="truncate text-sm text-fg" title={email}>
              {email}
            </p>
            {role !== 'member' && <p className="text-xs text-muted">{ROLE_NAMES[role]}</p>}
          </div>
          <div className="my-1 border-t border-line" role="separator" />
          {/* Choosing a link closes the menu (focus goes with the page, not back to the button). */}
          <Link to="/settings" role="menuitem" tabIndex={-1} onClick={() => setOpen(false)} className={item}>
            <Settings className="size-4 text-muted" aria-hidden="true" /> Settings
          </Link>
          {admin && (
            <Link to="/admin" role="menuitem" tabIndex={-1} onClick={() => setOpen(false)} className={item}>
              <ShieldCheck className="size-4 text-muted" aria-hidden="true" /> Admin
            </Link>
          )}
          <div className="my-1 border-t border-line" role="separator" />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              setOpen(false)
              onSignOut()
            }}
            className={item}
          >
            <LogOut className="size-4 text-muted" aria-hidden="true" /> Sign out
          </button>
        </div>
      )}
    </div>
  )
}
