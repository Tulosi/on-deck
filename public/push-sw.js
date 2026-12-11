// Web Push handler, loaded into the generated service worker (vite.config.ts → workbox.importScripts).
// Payload (sent by the `daily` Edge Function): { title, body, url, tag }.
/* eslint-env serviceworker */

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  const scope = self.registration.scope
  // The ?v= makes phones fetch the current logo: they kept the old one under the bare name (HTTP and service
  // worker caches). Bump it when the icon changes. The badge is Android's status-bar glyph: one colour, so a
  // white OD on nothing (public/badge.svg) rather than the app tile, which shows as a plain square there.
  const ICON = 'icon-192.png?v=2'
  event.waitUntil(
    self.registration.showNotification(data.title || 'On Deck', {
      body: data.body || '',
      tag: data.tag || undefined,
      icon: new URL(ICON, scope).href,
      badge: new URL('badge-96.png', scope).href,
      data: { url: new URL(data.url || '', scope).href },
    }),
  )
})

// Asks an open window whether it's the installed app (src/lib/push.ts answers). No answer within 250 ms (it
// has to be quick: a window can only be focused just after the tap): unknown.
function windowKind(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => resolve(null), 250)
    channel.port1.onmessage = (e) => {
      clearTimeout(timer)
      resolve(!!(e.data && e.data.installed))
    }
    try {
      client.postMessage({ type: 'window-kind' }, [channel.port2])
    } catch {
      clearTimeout(timer)
      resolve(null)
    }
  })
}

// Tapping a notification: bring up an open On Deck window on the notification's page, the installed app's window
// first (Firefox counts an ordinary browser tab of the site as one of ours too). If none is open, or moving it to
// the page fails, open the page in a new window. (Firefox on Android opens new windows in the browser, not in the
// installed app; nothing here can change that.)
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope
  event.waitUntil(
    (async () => {
      const ours = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) =>
        c.url.startsWith(self.registration.scope),
      )
      const kinds = await Promise.all(ours.map(windowKind))
      // The installed app first, then windows that didn't say, and ordinary browser tabs last.
      const rank = (k) => (k === true ? 0 : k === null ? 1 : 2)
      const order = ours.map((c, i) => [c, kinds[i]]).sort((a, b) => rank(a[1]) - rank(b[1]))
      const client = order.length ? order[0][0] : null
      if (client) {
        try {
          // Focus first: browsers only allow it right after the tap.
          const shown = 'focus' in client ? await client.focus() : client
          if (shown.url === url) return
          // navigate() resolves to null when it can't move the window (e.g. it isn't controlled by this worker).
          if ('navigate' in shown && (await shown.navigate(url))) return
        } catch {
          // Couldn't focus or move it: open the page instead, rather than leave you on whatever it was showing.
        }
      }
      await self.clients.openWindow(url)
    })(),
  )
})
