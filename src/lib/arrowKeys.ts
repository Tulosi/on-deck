import type { KeyboardEvent } from 'react'

/**
 * Arrow keys, Home and End for a row of tabs or radio buttons (put it on the group's onKeyDown, and give only the
 * chosen button tabIndex 0): moves the choice and the focus together, as the ARIA patterns expect.
 */
export function arrowKeys<T>(e: KeyboardEvent<HTMLElement>, values: readonly T[], current: T, choose: (v: T) => void) {
  const i = values.indexOf(current)
  const n = values.length
  const next =
    e.key === 'ArrowRight' || e.key === 'ArrowDown'
      ? (i + 1) % n
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
        ? (i - 1 + n) % n
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? n - 1
            : -1
  if (next < 0) return
  e.preventDefault()
  choose(values[next])
  e.currentTarget.querySelectorAll<HTMLElement>('[role=tab], [role=radio]')[next]?.focus()
}
