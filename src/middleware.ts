// The admin gate and the security headers.
//
// Everything under /admin and /api/admin is refused unless the request carries
// a valid Cloudflare Access token for this application. It lives here rather
// than inside the handlers because a gate that only covers the page is not a
// gate: the queue is an API, and the API is the thing worth protecting.
//
// The decision itself is in `lib/auth/adminGate.ts` so it can be tested
// without booting Astro; this file only supplies the environment and the
// response plumbing.

import { defineMiddleware } from 'astro:middleware'
import { adminGate } from './lib/auth/adminGate'
import { apiErrorResponse } from './lib/api/http'
import { applySecurityHeaders } from './lib/security/headers'
import { enforceRateLimit, rateLimitBucketFor } from './lib/security/rateLimit'

export const onRequest = defineMiddleware(async ({ request, url }, next) => {
  // Every response leaves through here, including the refusals below and the
  // redirects a page returns, so the security headers are applied once rather
  // than per route.
  let response: Response
  try {
    response = await handleRequest(request, url, next)
  } catch (error) {
    // An API caller gets the envelope with a generic message; the error
    // itself (which may name SQL) goes to the platform log only. A page keeps
    // Astro's own error handling.
    const refusal = apiErrorResponse(url.pathname)
    if (!refusal) throw error
    console.error(`[api] unhandled error on ${url.pathname}`, error)
    response = refusal
  }
  return applySecurityHeaders(response, {
    dev: import.meta.env.DEV,
    prod: import.meta.env.PROD,
    // The only per-route header decision is framing for /embed/*; passing the
    // path keeps that decision here rather than in the embed page.
    pathname: url.pathname,
  })
})

async function handleRequest(
  request: Request,
  url: URL,
  next: () => Promise<Response>,
): Promise<Response> {
  // Abuse protection for the expensive/unauthenticated surfaces. The policy
  // lives in `lib/security/rateLimit.ts`; this only decides that a matched
  // request is checked before anything does work.
  const bucket = rateLimitBucketFor(request)
  if (bucket) {
    const { env } = await import('cloudflare:workers')
    const limited = await enforceRateLimit(env.SESSION, request, bucket)
    if (limited) return limited
  }

  const refused = await adminGate(request, url.pathname, {
    dev: import.meta.env.DEV,
    loadConfig: async () => {
      const { env } = await import('cloudflare:workers')
      return { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD }
    },
  })
  if (refused) return refused

  return next()
}
