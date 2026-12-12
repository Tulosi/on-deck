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

// Asks an open window whether it's the installed app (src/lib/push.ts answers). Browsers only let a worker focus or
// open a window for a short time after the tap (Firefox: about a second, counted from the tap, and a cold-started
// worker has already used some), so the wait is short. No answer in time: unknown.
const PROBE_MS = 120
function windowKind(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => resolve(null), PROBE_MS)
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
//
// Speed matters more than choosing well: when the permission window closes before focus() / openWindow() is
// called, both are refused and the browser just comes to the front on whatever tab it had, which is what a tap
// that "didn't open the app" looks like. So: no waiting when there is nothing to choose between, a short wait when
// there is, and the page is always handed to an open window as a message too, so it ends up there even if the
// worker was refused.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope
  // What this tap did, kept for Settings → Notifications ("Last tap"): the next time it fails, it says why.
  const started = Date.now()
  const log = { at: new Date().toISOString(), url, steps: [] }
  const step = (what) => log.steps.push(`${Date.now() - started} ms: ${what}`)
  const save = async () => {
    try {
      const cache = await caches.open('tap-log')
      await cache.put('tap-log', new Response(JSON.stringify(log)))
    } catch {
      // Not worth failing a tap over.
    }
  }
  event.waitUntil(
    (async () => {
      try {
        await open()
      } finally {
        await save()
      }
    })(),
  )
  async function open() {
    {
      const ours = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) =>
        c.url.startsWith(self.registration.scope),
      )
      step(`${ours.length} On Deck window(s) open`)
      let client = ours[0] || null
      if (ours.length > 1) {
        const kinds = await Promise.all(ours.map(windowKind))
        // The installed app first, then windows that didn't say, and ordinary browser tabs last.
        const rank = (k) => (k === true ? 0 : k === null ? 1 : 2)
        const order = ours.map((c, i) => [c, kinds[i]]).sort((a, b) => rank(a[1]) - rank(b[1]))
        client = order[0][0]
      }
      if (client) {
        // If the worker is refused (or can't move the window), the page itself goes there when it next runs.
        try {
          client.postMessage({ type: 'open-url', url })
          step('told the open window where to go')
        } catch {
          // Nothing to do: the steps below still try.
        }
        try {
          // Focus first: browsers only allow it right after the tap.
          const shown = 'focus' in client ? await client.focus() : client
          step('focused the open window')
          if (shown.url === url) return step('it was already on the page')
          // navigate() resolves to null when it can't move the window (e.g. it isn't controlled by this worker).
          if ('navigate' in shown && (await shown.navigate(url))) return step('moved the open window to the page')
          step('the open window could not be moved')
        } catch (err) {
          step(`focus or move refused: ${err && err.message}`)
          // Couldn't focus or move it: open the page instead, rather than leave you on whatever it was showing.
        }
      }
      try {
        const opened = await self.clients.openWindow(url)
        step(opened ? 'opened a new window' : 'openWindow gave no window')
      } catch (err) {
        step(`openWindow refused: ${err && err.message}`)
        // Refused (the tap's permission ran out): the message above is all that's left.
      }
    }
  }
})
