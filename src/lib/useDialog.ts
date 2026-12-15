import { useEffect, useRef } from 'react'

/**
 * Shared behaviour for sheets and dialogs: Escape closes, focus moves inside on open and returns to whatever
 * opened it on close, Tab stays inside (the sheets are `aria-modal`, so the page behind must not take focus), and the
 * page behind doesn't scroll. Put the returned ref on the dialog panel.
 */
export function useDialog<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    const panel = ref.current
    // Focus the first control, or the panel itself.
    const first = panel?.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
    ;(first ?? panel)?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close.current()
        return
      }
      if (e.key !== 'Tab' || !panel) return
      // Keep Tab / Shift+Tab inside the panel: wrap from the last control to the first and back.
      const stops = [
        ...panel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      ].filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null)
      if (!stops.length) {
        e.preventDefault()
        panel.focus()
        return
      }
      const firstStop = stops[0]
      const lastStop = stops[stops.length - 1]
      const at = document.activeElement
      if (e.shiftKey && (at === firstStop || at === panel || !panel.contains(at))) {
        e.preventDefault()
        lastStop.focus()
      } else if (!e.shiftKey && (at === lastStop || !panel.contains(at))) {
        e.preventDefault()
        firstStop.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      opener?.focus?.({ preventScroll: true })
    }
  }, [open])
  return ref
}
