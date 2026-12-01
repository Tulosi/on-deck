import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * When `key` changes (Home's type filter), keeps the page at least as long as the part you'd scrolled through.
 *
 * Filtering makes the page shorter, and the rows that empty then fold away over a moment. Scrolled down far enough,
 * the page would end above the bottom of the window, and the browser would pull the scroll position up to match:
 * everything on screen slid down while the rows faded. Instead, the page keeps that length (a little empty space
 * at the very bottom), and gives it back as you scroll up, so nothing on screen moves on its own.
 *
 * The length is held on <main> (not the whole document), so the app's frame grows with it and the sidebar, which
 * sticks inside that frame, stays put. `root` is the page's own content, to tell when it's long enough again.
 */
export function useScrollRoom(key: string, root: RefObject<HTMLElement | null>) {
  // Where the bottom of the window was, and where <main> starts, as of the last scroll or resize: read before the
  // change, since reading layout after it (before the hold is set) would let the browser move the scroll position.
  const seen = useRef({ bottom: 0, mainTop: 0 })
  useEffect(() => {
    const note = () => {
      const main = document.getElementById('main')
      seen.current = {
        bottom: window.scrollY + window.innerHeight,
        mainTop: main ? main.getBoundingClientRect().top + window.scrollY : 0,
      }
    }
    note()
    window.addEventListener('scroll', note, { passive: true })
    window.addEventListener('resize', note)
    return () => {
      window.removeEventListener('scroll', note)
      window.removeEventListener('resize', note)
    }
  }, [])

  const first = useRef(true)
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const main = document.getElementById('main')
    const { bottom, mainTop } = seen.current
    if (!main || bottom <= window.innerHeight + 1) return // at the top: nothing to pull
    let hold = bottom
    main.style.minHeight = `${hold - mainTop}px`
    const stop = () => {
      main.style.minHeight = ''
      window.removeEventListener('scroll', release)
      clearTimeout(settle)
    }
    function release() {
      const need = window.scrollY + window.innerHeight
      // How long the page would be without the hold: the content's end plus <main>'s bottom padding.
      const el = root.current
      const natural = el
        ? el.getBoundingClientRect().bottom + window.scrollY + (parseFloat(getComputedStyle(main!).paddingBottom) || 0)
        : Infinity
      if (natural >= need - 1) return stop()
      if (need < hold) {
        hold = need
        main!.style.minHeight = `${hold - seen.current.mainTop}px`
      }
    }
    window.addEventListener('scroll', release, { passive: true })
    // Rows that fold away take a moment; after that, let go if the page turned out long enough anyway.
    const settle = window.setTimeout(release, 600)
    return stop
    // `root` is a ref: its object never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}
