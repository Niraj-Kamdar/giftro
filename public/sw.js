/*
 * Giftro's service worker: an offline shell and a cache for static assets.
 *
 * Deliberately conservative. Giftro is a signed-in product as much as a public
 * directory, and a service worker that caches the wrong response can serve one
 * person's sheet, session or search results to the next. So:
 *
 * - API responses are never intercepted (no `respondWith`, no cache), and
 *   neither are non-GET requests.
 * - Navigations are network-only. Nothing HTML is cached, so `/app`,
 *   `/<handle>/edit` and every other authenticated page can never be replayed
 *   from disk. The one fallback is a static offline page when the network is
 *   gone.
 * - Only same-origin static assets (hashed `/_astro/` chunks, fonts, icons,
 *   the manifest) are cached, cache-first. Those are immutable or effectively
 *   so, and they are what makes a second visit fast.
 *
 * Bump VERSION when the asset policy changes: activation deletes every cache
 * that is not the current pair.
 */

const VERSION = 'v1'
const SHELL_CACHE = `giftro-shell-${VERSION}`
const ASSET_CACHE = `giftro-assets-${VERSION}`

/** Small, static, and safe: no HTML that could carry a session. */
const SHELL = [
  '/offline',
  '/manifest.webmanifest',
  '/giftro.svg',
  '/icons/favicon-32.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
]

const STATIC_PREFIXES = ['/_astro/', '/fonts/', '/icons/']
const STATIC_FILES = new Set(['/giftro.svg', '/manifest.webmanifest'])

/** Old hashed chunks pile up across deploys; keep the recent ones. */
const MAX_ASSETS = 80

const isStaticAsset = (pathname) =>
  STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
  STATIC_FILES.has(pathname)

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      // `reload` so a deploy's new offline page is not shadowed by the HTTP cache.
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, ASSET_CACHE])
      const names = await caches.keys()
      await Promise.all(names.filter((name) => !keep.has(name)).map((name) => caches.delete(name)))
      await self.clients.claim()
    })(),
  )
})

async function trim(cache) {
  const keys = await cache.keys()
  if (keys.length <= MAX_ASSETS) return
  // Cache keys iterate in insertion order, so this drops the oldest.
  await Promise.all(
    keys.slice(0, keys.length - MAX_ASSETS).map((key) => cache.delete(key)),
  )
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // Never cache or replay an API response. See the header comment.
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request)
        } catch {
          return (await caches.match('/offline')) ?? Response.error()
        }
      })(),
    )
    return
  }

  if (!isStaticAsset(url.pathname)) return

  event.respondWith(
    (async () => {
      const cache = await caches.open(ASSET_CACHE)
      const hit = await cache.match(request)
      if (hit) return hit

      const response = await fetch(request)
      // `basic` rules out an opaque cross-origin response, and `ok` rules out
      // caching a 404 or a redirect for a chunk that may exist next deploy.
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone())
        await trim(cache)
      }
      return response
    })(),
  )
})
