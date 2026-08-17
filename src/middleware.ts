// The admin gate.
//
// Everything under /admin and /api/admin is refused unless the request carries
// a valid Cloudflare Access token for this application. It lives here rather
// than inside the handlers because a gate that only covers the page is not a
// gate: the queue is an API, and the API is the thing worth protecting.
//
// It fails closed. An unconfigured deployment — no team domain, no audience —
// refuses every admin request rather than serving the queue to the internet
// while somebody gets round to setting Access up.

import { defineMiddleware } from 'astro:middleware'
import { readAccessToken, verifyAccessJwt } from './lib/auth/access'

const ADMIN_PREFIXES = ['/admin', '/api/admin']

const isAdminPath = (pathname: string) =>
  ADMIN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))

// The signed-in surface answers on its own hostname without a second
// deployment: one Worker answers on every hostname already, so this rewrites
// app.giftro.dev/<path> to the /app/<path> routes that actually exist. API
// calls and static assets pass through untouched — the app's own frontend
// calls `/api/...` relative to whatever host served it, and rewriting those
// too would send them looking for routes under /app that do not exist.
const APP_HOST = 'app.giftro.dev'

const isPassthroughPath = (pathname: string) =>
  pathname.startsWith('/api/') ||
  pathname.startsWith('/_astro/') ||
  pathname.split('/').pop()!.includes('.')

function forbidden(pathname: string, message: string): Response {
  if (pathname.startsWith('/api/')) {
    return new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message } }), {
      status: 403,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  }

  return new Response(message, {
    status: 403,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })
}

export const onRequest = defineMiddleware(async ({ request, url }, next) => {
  if (url.hostname === APP_HOST && !isPassthroughPath(url.pathname)) {
    const target = url.pathname === '/' ? '/app' : `/app${url.pathname}`
    return next(target + url.search)
  }

  if (!isAdminPath(url.pathname)) return next()

  // Local dev has no Cloudflare account in front of it, and the whole point of
  // this project's setup is that it runs without one.
  if (import.meta.env.DEV) return next()

  // Imported here rather than at the top of the file: this module is also
  // evaluated while prerendering the static pages at build time, where there is
  // no Worker environment to read.
  // Annotated, because wrangler types these as the literal `""` they hold in
  // wrangler.jsonc today — which would make the check below look pointless.
  const { env } = await import('cloudflare:workers')
  const teamDomain: string = env.ACCESS_TEAM_DOMAIN
  const aud: string = env.ACCESS_AUD

  if (!teamDomain || !aud) {
    return forbidden(url.pathname, 'The admin area is not configured on this deployment.')
  }

  const token = readAccessToken(request)
  const identity = token ? await verifyAccessJwt(token, { teamDomain, aud }) : null

  if (!identity) return forbidden(url.pathname, 'Not signed in to the admin area.')

  return next()
})
