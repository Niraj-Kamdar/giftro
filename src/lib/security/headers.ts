/**
 * Security headers for every response the Worker serves.
 *
 * The CSP is a pragmatic allowlist, not a tight one, because three things on
 * this site genuinely need room:
 *
 * - Astro emits inline hydration scripts and inline styles, and the font
 *   stylesheet in `Base.astro` uses an inline `onload` handler, so
 *   `script-src`/`style-src` need `'unsafe-inline'` today. Removing it means
 *   hashes or nonces threaded through Astro's output and that handler rewritten.
 * - Privy (embedded wallets) loads and frames its own origin, hence
 *   `https://*.privy.io` in script/connect/frame.
 * - The wallet stack and the GIF exporter use WebAssembly, which needs
 *   `'wasm-unsafe-eval'`; it is not the same as allowing `eval`.
 *
 * What must be tightened later:
 *
 * - Drop `'unsafe-inline'` from `script-src` once the font `onload` hack is
 *   replaced (X-066) and Astro is run with a CSP nonce or hash.
 * - Narrow `img-src https:` to the origins actually used once avatars are
 *   uploaded rather than seeded.
 * - Add `require-trusted-types-for 'script'` if the React surface ever starts
 *   assigning to `innerHTML`.
 * - Report violations (`report-uri`/`report-to`) before tightening, so a
 *   blocked wallet flow is visible instead of a silent broken button.
 *
 * `frame-ancestors 'none'` is the default, and the only exception is the embed
 * widget at `/embed/*` (F-017): that route exists to be framed, so it gets
 * `frame-ancestors *` and no `X-Frame-Options`. It is the minimal embed -- no
 * header, share strip, mint or account control -- so there is no privileged
 * action for a clickjack to reach. Nothing else is ever relaxed: the sheet and
 * the editor keep `'none'`/`DENY`.
 */

export type SecurityHeaderOptions = {
  /** Vite dev server: HMR needs `eval` and a websocket to localhost. */
  dev: boolean
  /** Production build: the only place HSTS is meaningful (and safe). */
  prod: boolean
  /**
   * The response's path. Only used to decide whether this is the embeddable
   * widget; omitted means the strict default, which is also what the static
   * `public/_headers` copy must keep matching.
   */
  pathname?: string
}

/**
 * `/embed` and everything under it, and nothing else. Matched on a path
 * segment boundary so `/embedding` is not accidentally frameable.
 */
export function isEmbeddablePath(pathname: string | undefined): boolean {
  return pathname === '/embed' || pathname?.startsWith('/embed/') === true
}

const PRIVY = 'https://*.privy.io'

export function securityHeaders({
  dev,
  prod,
  pathname,
}: SecurityHeaderOptions): Record<string, string> {
  const embeddable = isEmbeddablePath(pathname)

  const scriptSrc = [
    "'self'",
    // Astro's inline hydration scripts, plus the inline font `onload`.
    "'unsafe-inline'",
    // WASM compilation for the wallet stack and gif.js/gifsicle. Not `eval`.
    "'wasm-unsafe-eval'",
    PRIVY,
    ...(dev ? ["'unsafe-eval'"] : []),
  ]

  const connectSrc = [
    "'self'",
    PRIVY,
    // Browser-side Solana RPC. The public Helius key is origin-gated to
    // giftro.fun, and the public cluster endpoint is the fallback.
    'https://*.helius-rpc.com',
    'https://*.solana.com',
    // Listed even though pricing is server-side today: the quote is the only
    // thing the browser asks for, and if a client ever reads the feed directly
    // this is the origin it would need.
    'https://*.coingecko.com',
    ...(dev
      ? ['ws://localhost:*', 'http://localhost:*', 'ws://127.0.0.1:*', 'http://127.0.0.1:*']
      : []),
  ]

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    // The one per-route exception: the embed widget exists to be framed.
    embeddable ? 'frame-ancestors *' : "frame-ancestors 'none'",
    "form-action 'self'",
    "manifest-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    // Tailwind and Astro both emit inline <style>; the display fonts come from
    // Google Fonts, and the OG renderer's TTFs are self-hosted under /fonts.
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,
    `font-src 'self' data: https://fonts.gstatic.com`,
    "img-src 'self' data: blob: https:",
    `connect-src ${connectSrc.join(' ')}`,
    `frame-src 'self' ${PRIVY}`,
    // gif.js spawns its worker from /gif.worker.js; Privy may use blob workers.
    "worker-src 'self' blob:",
  ]

  return {
    'content-security-policy': directives.join('; '),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    // Nothing on the site asks for these; denying them means an injected
    // script cannot either.
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    // The CSP directive is the modern gate; this is for browsers that predate
    // it. Omitted on the embed route, which the CSP there explicitly allows to
    // be framed -- DENY would contradict it in exactly those old browsers.
    ...(embeddable ? {} : { 'x-frame-options': 'DENY' }),
    ...(prod
      ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' }
      : {}),
  }
}

/**
 * Adds the headers without clobbering anything a route set itself. Redirect
 * responses have an immutable header guard, so the fallback is to rebuild the
 * response around a mutable copy of its headers.
 */
export function applySecurityHeaders(
  response: Response,
  options: SecurityHeaderOptions,
): Response {
  const values = securityHeaders(options)

  const apply = (headers: Headers) => {
    for (const [name, value] of Object.entries(values)) {
      if (!headers.has(name)) headers.set(name, value)
    }
  }

  try {
    apply(response.headers)
    return response
  } catch {
    const headers = new Headers(response.headers)
    apply(headers)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}
