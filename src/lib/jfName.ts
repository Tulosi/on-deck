// "Jellyfin" or "Emby": the two share one connection (Jellyfin began as a fork of Emby), so labels follow
// whichever the user linked. Set from the connection status; remembered so the first paint already says the
// right name.
export type JfProduct = 'jellyfin' | 'emby'

const KEY = 'od-jf-product'
let product: JfProduct = (() => {
  try {
    return localStorage.getItem(KEY) === 'emby' ? 'emby' : 'jellyfin'
  } catch {
    return 'jellyfin'
  }
})()

/** The linked server's product name, for text: "Jellyfin" or "Emby". */
export const jfName = () => (product === 'emby' ? 'Emby' : 'Jellyfin')

export const productLabel = (p: JfProduct | null | undefined) => (p === 'emby' ? 'Emby' : 'Jellyfin')

export function setJfProduct(p: JfProduct | null | undefined) {
  if (!p) return
  product = p
  try {
    localStorage.setItem(KEY, p)
  } catch {
    /* private window: falls back to Jellyfin until the status loads */
  }
}
