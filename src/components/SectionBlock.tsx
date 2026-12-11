import { useId, useRef, type ReactNode } from 'react'
import clsx from 'clsx'
import { ChevronDown } from 'lucide-react'

/**
 * One Library section (a sort band, a group, or a letter): a heading that folds it shut or opens it, with a count and a
 * rule across, then its content. The heading sticks just under the toolbar while you scroll through the section, so you
 * always know where you are. Folding is instant: it's a tap you'll make often.
 */
export function SectionBlock({
  label,
  hint,
  count,
  folded,
  onToggle,
  letter,
  anchor,
  top = 'top-[6.5rem] sm:top-[6.25rem]',
  children,
}: {
  label?: string
  /** The range a band covers ("under 10h"), quieter than the label. */
  hint?: string
  count: number
  folded: boolean
  onToggle: () => void
  /** A single letter: set in the mono face, a touch larger. */
  letter?: boolean
  /** The id the A–Z rail scrolls to. */
  anchor?: string
  /** Where the heading sticks: under the app toolbar by default; a page without one passes `top-0`. */
  top?: string
  children: ReactNode
}) {
  const id = useId()
  const section = useRef<HTMLElement>(null)
  // Folding a long section whose heading is pinned under the toolbar would leave the page somewhere unrelated:
  // bring the (now short) section back into view.
  const toggle = () => {
    if (!folded && section.current && section.current.getBoundingClientRect().top < 100) {
      requestAnimationFrame(() => section.current?.scrollIntoView({ block: 'start' }))
    }
    onToggle()
  }
  // No label: one flat section (a sort with nothing to cut by).
  if (!label) return <section>{children}</section>
  return (
    <section ref={section} id={anchor} className="scroll-mt-32 space-y-2">
      {/* Phones: the toolbar is 3rem under the 3.5rem top bar; from sm up it is 2.75rem. */}
      <h2
        className={clsx(
          'sticky z-[5] -mx-1 flex items-center gap-3 bg-bg/95 px-1 py-1.5 tracking-tight text-fg',
          top,
          letter ? 'text-xl font-semibold' : 'text-lg font-semibold',
        )}
      >
        <button
          type="button"
          aria-expanded={!folded}
          aria-controls={id}
          onClick={toggle}
          className="hit group/fold -ml-1 flex items-baseline gap-2 rounded-md px-1 text-left transition-transform duration-100 ease-out active:scale-[0.98] motion-reduce:transition-none"
        >
          <ChevronDown
            aria-hidden="true"
            className={clsx(
              'size-4 shrink-0 self-center text-faint transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none group-hover/fold:text-muted',
              folded && '-rotate-90',
            )}
          />
          <span className={clsx(letter && 'font-mono')}>{label}</span>
          {hint && <span className="text-sm font-normal text-muted">{hint}</span>}
          <span className="font-mono text-xs font-normal text-faint tabular-nums">
            {count}
            <span className="sr-only">{count === 1 ? ' title' : ' titles'}</span>
          </span>
        </button>
        <span aria-hidden="true" className="h-px flex-1 bg-line" />
      </h2>
      {/* A folded section isn't mounted at all, so its rows and posters cost nothing while shut. */}
      <div id={id} hidden={folded}>
        {!folded && children}
      </div>
    </section>
  )
}
