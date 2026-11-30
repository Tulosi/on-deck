import clsx from 'clsx'
import type { ReactNode } from 'react'

/**
 * Skeleton pieces: "greeked" stand-ins for text and controls that are still loading. Each one takes the space the
 * real thing will, so nothing moves when it arrives.
 *
 * - `SkelText` is a pill inside a box one line tall. Give it the same text size as the text it stands in for
 *   (`text-sm`, `text-xs`…) and a width about as long as that text usually is. The pill is about 60% of the line.
 * - `SkelDot` stands in for an icon.
 * - `SkelBox` is for a control or a picture (a field, a chip, a cover).
 *
 * They don't pulse by themselves: wrap the group in `<Skeleton>`, which pulses it as one (no pulse with reduced
 * motion) and tells screen readers it's loading.
 */
export const skelPulse = 'animate-pulse motion-reduce:animate-none'

export function Skeleton({
  label = 'Loading',
  className,
  children,
  as: Tag = 'div',
}: {
  label?: string
  className?: string
  children: ReactNode
  as?: 'div' | 'span' | 'li' | 'ul'
}) {
  return (
    <Tag role="status" aria-busy="true" className={clsx(skelPulse, className)}>
      <span className="sr-only">{label}…</span>
      {children}
    </Tag>
  )
}

/** One line of text, greeked. `className` sets the text size (for the line height) and the pill's width. */
export function SkelText({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={clsx('flex h-[1lh] items-center', className)}>
      <span className="block h-[0.6lh] w-full rounded-full bg-raised" />
    </span>
  )
}

/** An icon's place: a dot the icon's size (`size-4` by default). */
export function SkelDot({ className }: { className?: string }) {
  return <span aria-hidden="true" className={clsx('block shrink-0 rounded-full bg-raised', className ?? 'size-4')} />
}

/** A control or picture: give it the real thing's size and corner radius. */
export function SkelBox({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <span aria-hidden="true" className={clsx('block', className ?? 'rounded-md bg-raised')}>
      {children}
    </span>
  )
}

/** A field or button outline with a pill where its text goes: reads as "a control, loading", not an empty box. */
export function SkelField({ className, text = 'w-24' }: { className?: string; text?: string }) {
  return (
    <span aria-hidden="true" className={clsx('flex h-11 items-center rounded-md border border-line px-3 sm:h-9', className)}>
      <SkelText className={clsx('text-sm', text)} />
    </span>
  )
}
