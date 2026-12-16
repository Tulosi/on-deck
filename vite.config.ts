import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/**
 * Rolling version: MAJOR, then the build number (the commit count on main, so it goes up by itself with every
 * push). Shown quietly on Settings as "v0.312, 23 Nov 2026" (commit date), with the commit hash on hover.
 * MAJOR stays 0 until the owner calls it 1.0.
 */
const MAJOR = 0

function appVersion() {
  const git = (cmd: string) => {
    try {
      return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim()
    } catch {
      return ''
    }
  }
  // A Docker build has no git history, so the image's build arguments carry the same three facts (see container/Dockerfile).
  const env = process.env
  return {
    build: env.ONDECK_BUILD || (git('rev-list --count HEAD') ? `${MAJOR}.${git('rev-list --count HEAD')}` : 'dev'),
    date: env.ONDECK_BUILD_DATE || git('log -1 --format=%cs'),
    sha: env.ONDECK_SHA || git('rev-parse --short HEAD'),
  }
}

// GitHub Pages serves the site from /<repo-name>/. Override with VITE_BASE if the repo name changes.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // The self-host build (`npm run build:selfhost`) is served from the container's root and reads its backend address
  // at run time from /config.js (see container/server.ts), so one image fits every install.
  const selfhost = env.VITE_TARGET === 'selfhost'
  const base = selfhost || mode !== 'production' ? '/' : (env.VITE_BASE ?? '/on-deck/')

  return {
    base,
    build: { outDir: selfhost ? 'dist-selfhost' : 'dist' },
    define: { __APP_VERSION__: JSON.stringify(appVersion()) },
    // Live updates and file storage aren't used: small stand-ins replace supabase-js's realtime and storage clients
    // (see src/lib/realtimeStub.ts and storageStub.ts).
    resolve: {
      alias: {
        '@supabase/realtime-js': fileURLToPath(new URL('./src/lib/realtimeStub.ts', import.meta.url)),
        '@supabase/storage-js': fileURLToPath(new URL('./src/lib/storageStub.ts', import.meta.url)),
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      // Self-host only: load the install's address before the app starts (a plain script, so it runs first).
      selfhost && {
        name: 'ondeck-selfhost-config',
        transformIndexHtml: () => [{ tag: 'script', attrs: { src: '/config.js' }, injectTo: 'head-prepend' as const }],
      },
      VitePWA({
        // 'prompt': a new version waits until you reload (src/lib/pwaUpdate.ts offers it with a toast), instead of the old
        // one hanging on until a second reload.
        registerType: 'prompt',
        includeAssets: ['icon.svg'],
        // Web Push: the generated service worker also loads the push handler (public/push-sw.js).
        workbox: {
          importScripts: ['push-sw.js'],
          // Big code that most visits never open (the password-strength word lists, the Stats charts) isn't downloaded
          // with every install and update: it is kept the first time it is used instead (the rule below).
          manifestTransforms: [
            async (entries) => ({
              manifest: entries.filter((e) => !(e.url.startsWith('assets/') && e.url.endsWith('.js') && e.size > 500_000)),
              warnings: [],
            }),
          ],
          // Posters, backdrops and cast photos (TMDB, IGDB): kept after the first view so they show at once next time,
          // even after the browser clears its own cache. Only good answers are kept (the images load with CORS, so a
          // failure can't be stored as an unreadable response).
          // Self-host: the server's own routes are never the app's pages.
          ...(selfhost ? { navigateFallbackDenylist: [/^\/(auth|rest|functions|healthz|config\.js)/] } : {}),
          runtimeCaching: [
            // Self-host: the install's address, fresh when online and the last one when not.
            ...(selfhost
              ? [{ urlPattern: /\/config\.js$/, handler: 'NetworkFirst' as const, options: { cacheName: 'install-config' } }]
              : []),
            {
              // Built files have a hash in their name, so a kept copy is never stale.
              urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.includes('/assets/') && url.pathname.endsWith('.js'),
              handler: 'CacheFirst',
              options: { cacheName: 'lazy-code', expiration: { maxEntries: 40 }, cacheableResponse: { statuses: [200] } },
            },
            {
              urlPattern: /^https:\/\/(image\.tmdb\.org|images\.igdb\.com)\//,
              handler: 'CacheFirst',
              options: {
                cacheName: 'cover-art',
                expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 24 * 60 * 60, purgeOnQuotaError: true },
                cacheableResponse: { statuses: [200] },
              },
            },
          ],
        },
        manifest: {
          name: 'On Deck',
          short_name: 'On Deck',
          description: 'The movies, shows, games and books you actually intend to get to.',
          theme_color: '#1e1812',
          background_color: '#1e1812',
          display: 'standalone',
          start_url: base,
          scope: base,
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
            // Android cuts the home-screen icon to its own shape (a circle…): these fill the whole canvas, so no tile
            // shows inside the shape. The mark stays in the middle 80% (the safe zone).
            { src: 'icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
            { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
  }
})
