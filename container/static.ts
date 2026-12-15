// Serves the built app: caching that suits a PWA, gzip for text, and the single-page fallback.

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  woff: 'font/woff',
  txt: 'text/plain; charset=utf-8',
  map: 'application/json',
}
const COMPRESSIBLE = /^(text\/|application\/(json|manifest\+json)|image\/svg)/

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
}

/** Hashed build files never change; the service worker and the page itself must always be asked for again. */
function cacheFor(path: string): string {
  if (path.startsWith('/assets/') || /^\/workbox-[\w-]+\.js$/.test(path)) return 'public, max-age=31536000, immutable'
  if (path === '/sw.js' || path === '/registerSW.js' || path === '/index.html' || path === '/manifest.webmanifest') return 'no-cache'
  return 'public, max-age=86400'
}

/** The file for a request path inside `root`, or null (nothing there, or a path that climbs out of it). */
export async function resolveFile(root: string, pathname: string): Promise<string | null> {
  let path: string
  try {
    path = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (path.includes('\0') || path.split('/').includes('..')) return null
  const file = `${root}${path.endsWith('/') ? path + 'index.html' : path}`
  try {
    return (await Deno.stat(file)).isFile ? file : null
  } catch {
    return null
  }
}

async function send(req: Request, file: string, type: string, cache: string, status = 200): Promise<Response> {
  const headers = new Headers({ 'Content-Type': type, 'Cache-Control': cache, Vary: 'Accept-Encoding', ...SECURITY })
  const body = req.method === 'HEAD' ? null : (await Deno.open(file)).readable
  const gzip = !!body && COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers.get('accept-encoding') ?? '')
  if (gzip) headers.set('Content-Encoding', 'gzip')
  else if (req.method !== 'HEAD') headers.set('Content-Length', String((await Deno.stat(file)).size))
  return new Response(gzip ? body!.pipeThrough(new CompressionStream('gzip')) : body, { status, headers })
}

export async function serveStatic(req: Request, root: string): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD')
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
  const { pathname } = new URL(req.url)
  const file = await resolveFile(root, pathname)
  if (file) {
    const type = TYPES[file.split('.').pop() ?? ''] ?? 'application/octet-stream'
    return send(req, file, type, cacheFor(pathname.endsWith('/') ? `${pathname}index.html` : pathname))
  }
  // A page address the app handles itself (/library, /title/…): the app, so reloads and shared links work.
  // Anything that looks like a file (has an extension) is a real 404.
  if (!/\.[a-z0-9]+$/i.test(pathname)) {
    const index = await resolveFile(root, '/index.html')
    if (index) return send(req, index, TYPES.html, 'no-cache')
  }
  return new Response('Not found', { status: 404, headers: SECURITY })
}
