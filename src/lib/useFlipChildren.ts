import { useLayoutEffect } from 'react'

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'

/**
 * When a child of `box` comes or goes (a Home row emptying, or coming back on Undo), the children that stay slide from
 * where they were to where they are now, and one that's added fades in. Positions are read relative to the container
 * (give it `relative`), so scrolling between changes doesn't throw them off. Nothing moves with reduced motion.
 * Takes the element itself (from a callback ref), so it starts watching whenever the container mounts.
 * Only changes you cause move (a click or key press in the last couple of seconds: Clear all, Dismiss, Undo). Rows
 * arriving as data loads just take their places, so a page opens with everything already where it belongs.
 */
export function useFlipChildren(box: HTMLElement | null) {
  useLayoutEffect(() => {
    if (!box) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    const at = (el: HTMLElement) => ({ x: el.offsetLeft, y: el.offsetTop })
    let last = new Map<Element, { x: number; y: number }>()
    let sliding = 0
    const measure = () => {
      last = new Map([...box.children].map((el) => [el, at(el as HTMLElement)]))
    }
    measure()

    let input = -Infinity
    const onInput = () => (input = performance.now())
    document.addEventListener('pointerdown', onInput, true)
    document.addEventListener('keydown', onInput, true)

    const mo = new MutationObserver((records) => {
      const added = new Set(records.flatMap((r) => [...r.addedNodes]))
      const byYou = performance.now() - input < 2000
      if (byYou && !reduce.matches) {
        const moves: Animation[] = []
        for (const el of box.children) {
          const was = last.get(el)
          if (added.has(el) || !was) {
            el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: EASE })
            continue
          }
          const now = at(el as HTMLElement)
          const dx = was.x - now.x
          const dy = was.y - now.y
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
            moves.push(el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 280, easing: EASE }))
          }
        }
        // While a row slides in from the side it starts past the page's edge (it already has its new, wider size):
        // clip the box sideways until it lands, so the page doesn't grow a horizontal scroll bar for a moment.
        if (moves.length) {
          box.style.overflowX = 'clip'
          sliding++
          void Promise.allSettled(moves.map((a) => a.finished)).then(() => {
            // Only once the last of any overlapping slides has landed.
            if (--sliding === 0) box.style.overflowX = ''
          })
        }
      }
      measure()
    })
    mo.observe(box, { childList: true })
    // A window resize moves things without a change of children: just take the new positions.
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    return () => {
      document.removeEventListener('pointerdown', onInput, true)
      document.removeEventListener('keydown', onInput, true)
      mo.disconnect()
      ro.disconnect()
    }
  }, [box])
}
