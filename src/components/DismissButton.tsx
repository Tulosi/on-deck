import clsx from 'clsx'
import { X } from 'lucide-react'

/**
 * Home's quiet ×: faint until pointed at. With a mouse it only appears while hovering its card or row (the
 * nearest `group`) or when focused; on touch screens it stays, faint, since there's no hover. 44px to tap either way.
 */
export function DismissButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title="Dismiss"
      className={clsx(
        'hit grid size-8 flex-none place-items-center rounded-md text-faint transition-opacity hover:bg-raised hover:text-fg',
        'pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100',
        className,
      )}
    >
      <X className="size-4" aria-hidden="true" />
    </button>
  )
}
