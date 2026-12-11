import { useRef, useState, type PointerEvent } from 'react'
import clsx from 'clsx'
import { RAIL_LETTERS } from '../lib/sections'

/** The id a section's heading scrolls to for this letter. */
export const letterAnchor = (key: string) => `letter-${key === '—' ? 'other' : key}`

/**
 * A–Z down the right edge while sorted Alphabetical. Tap a letter, or drag a finger down the strip (a bubble shows the
 * letter). A letter with no titles goes to the next one that has some. It sits between the toolbar and the bottom nav
 * and, on short screens, shows every other letter. Only shown from 40 titles up: a short list doesn't need it.
 */
export function LetterRail({ present }: { present: Map<string, string> }) {
  const [bubble, setBubble] = useState<string | null>(null)
  const last = useRef<string | null>(null)
  const shownBubble = useRef('')
  if (bubble) shownBubble.current = bubble
  const letters = RAIL_LETTERS.filter((l) => l !== '—' || present.has('—'))

  const jump = (l: string, opts: { focus?: boolean } = {}) => {
    const at = RAIL_LETTERS.indexOf(l)
    const target = RAIL_LETTERS.slice(at).find((x) => present.has(x)) ?? [...RAIL_LETTERS].reverse().find((x) => present.has(x))
    if (!target) return
    const el = document.getElementById(letterAnchor(present.get(target) ?? target))
    // Always instant: a jump you make by key or finger repeats often, and a glide would be slower than the keystroke.
    el?.scrollIntoView({ behavior: 'auto', block: 'start' })
    if (opts.focus) el?.querySelector<HTMLElement>('h2 button')?.focus({ preventScroll: true })
  }
  const letterAt = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    // On short screens every other letter is hidden, so the strip is divided among the ones showing.
    const shown = window.matchMedia('(max-height: 700px)').matches ? letters.filter((_, n) => n % 2 === 0) : letters
    const i = Math.min(shown.length - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * shown.length)))
    return shown[i]
  }
  // Scrubbing jumps only when the letter changes, and without easing (each smooth scroll would cancel the last).
  const scrub = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'touch' && e.buttons === 0) return
    const l = letterAt(e)
    if (l === last.current) return
    last.current = l
    setBubble(l)
    jump(l)
  }
  const end = () => {
    last.current = null
    setBubble(null)
  }

  return (
    <>
      <nav
        aria-label="Jump to letter"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          scrub(e)
        }}
        onPointerMove={scrub}
        onPointerUp={end}
        onPointerCancel={end}
        style={{ touchAction: 'none' }}
        className="fixed top-[7.25rem] right-0 bottom-[4.75rem] z-[4] flex w-8 flex-col justify-center py-1 sm:top-[7.5rem] md:right-1 md:bottom-6"
      >
        {letters.map((l, n) => (
          <button
            key={l}
            type="button"
            // Keyboard (detail 0) only: a pointer press is handled by the strip, so it doesn't jump twice.
            onClick={(e) => e.detail === 0 && present.has(l) && jump(l, { focus: true })}
            aria-label={l === '—' ? 'Jump to other' : present.has(l) ? `Jump to ${l}` : `No titles under ${l}; jumps to the next letter`}
            aria-disabled={!present.has(l)}
            tabIndex={present.has(l) ? 0 : -1}
            className={clsx(
              'grid min-h-0 flex-1 place-items-center rounded font-mono text-[10px] leading-none outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-accent active:bg-line/60',
              present.has(l) ? 'font-semibold text-accent-ink' : 'text-faint',
              n % 2 === 1 && '[@media(max-height:700px)]:hidden',
            )}
          >
            {l === '—' ? '…' : l}
          </button>
        ))}
      </nav>
      {shownBubble.current && (
        <div
          aria-hidden="true"
          className={clsx(
            'pointer-events-none fixed top-1/2 right-12 z-30 grid size-14 -translate-y-1/2 place-items-center rounded-2xl bg-raised font-mono text-3xl font-semibold text-fg shadow-lg transition-opacity duration-100 motion-reduce:transition-none',
            bubble ? 'opacity-100' : 'opacity-0',
          )}
        >
          {shownBubble.current === '—' ? '…' : shownBubble.current}
        </div>
      )}
    </>
  )
}
