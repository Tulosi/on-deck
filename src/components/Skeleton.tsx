import clsx from 'clsx'
import type { ReactNode } from 'react'

/**
 * Loading placeholders ("bones") in the shape of what's coming. Text becomes a pill inside a box of the text's own
 * line height, so nothing moves when the words arrive. The bones breathe slowly; with reduced motion they hold still.
 */
const bone = 'bg-fg/14 motion-safe:animate-skeleton motion-reduce:opacity-75'

/**
 * Wraps a group of bones, announced once ("Loading region…"). The bones are empty, so screen readers skip them; they sit
 * directly inside, so the wrapper's own spacing (space-y, gap, grid) lays them out.
 */
export function Loading({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}…</span>
      {children}
    </div>
  )
}

const LINE = { xs: 'h-4', sm: 'h-5', base: 'h-6', lg: 'h-7', xl: 'h-8' } as const
const PILL = { xs: 'h-2', sm: 'h-2.5', base: 'h-3', lg: 'h-4', xl: 'h-5' } as const

/** One line of text: `w` is a width class (w-40, w-2/3 …), `size` the text size it stands in for. */
export function BoneText({ w, size = 'sm', className }: { w: string; size?: keyof typeof LINE; className?: string }) {
  return (
    <span className={clsx('flex items-center', LINE[size], className)}>
      <span className={clsx('block max-w-full rounded-full', PILL[size], w, bone)} />
    </span>
  )
}

/** Anything that isn't text (a field, a button, a cover, an icon): size and corner radius come in `className`. */
export function Bone({ className }: { className: string }) {
  return <span className={clsx('block', bone, className)} />
}
