// Puts focus in the top bar's search box (the empty Home's and the setup guide's Search button).
export const FOCUS_SEARCH = 'ondeck:focus-search'

/** Focuses the search box; false when there's none on screen (the caller can open /search instead). */
export function focusSearch(): boolean {
  document.dispatchEvent(new Event(FOCUS_SEARCH))
  const a = document.activeElement
  return a instanceof HTMLInputElement && a.type === 'search' && a.getClientRects().length > 0
}
