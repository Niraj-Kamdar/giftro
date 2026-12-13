// The admin gate, the admin audit and the security headers.
//
// Everything under /admin and /api/admin is refused unless the request carries
// a valid Cloudflare Access token for this application. It lives here rather
// than inside the handlers because a gate that only covers the page is not a
// gate: the queue is an API, and the API is the thing worth protecting.
//
// The same place records the audit trail: after a successful non-GET request
// to /api/admin, one `admin_audit` row is written with the path, the method,
// the status and the Access identity. Doing it here rather than in each
// handler means a route added later is audited without anybody remembering to.
//
// The gate's decision itself is in `lib/auth/adminGate.ts` so it can be tested
// without booting Astro; this file only supplies the environment and the
// response plumbing.

import { defineMiddleware } from 'astro:middleware'
import { adminGate, isAdminPath, type AdminGateOptions } from './lib/auth/adminGate'
import type { AccessIdentity } from './lib/auth/access'
import { apiErrorResponse } from './lib/api/http'
import { applySecurityHeaders } from './lib/security/headers'
import { enforceRateLimit, rateLimitBucketFor } from './lib/security/rateLimit'
import { adminAuditEntry } from './lib/moderation/audit'
import { writeAdminAudit } from './lib/db/moderation'

type Outcome = {
  response: Response
  /**
   * The email Access verified, if any. Null under the dev bypass and for a
   * service token, which is why the actor below has a second fallback.
   */
  accessEmail: string | null
}

export const onRequest = defineMiddleware(async ({ request, url, locals }, next) => {
  // Every response leaves through here, including the refusals below and the
  // redirects a page returns, so the security headers are applied once rather
  // than per route.
  let outcome: Outcome
  try {
    outcome = await handleRequest(request, url, locals, next)
  } catch (error) {
    // An API caller gets the envelope with a generic message; the error
    // itself (which may name SQL) goes to the platform log only. A page keeps
    // Astro's own error handling.
    const refusal = apiErrorResponse(url.pathname)
    if (!refusal) throw error
    console.error(`[api] unhandled error on ${url.pathname}`, error)
    outcome = { response: refusal, accessEmail: null }
  }

  await recordAdminWrite(request, url.pathname, outcome)

  return applySecurityHeaders(outcome.response, {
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
  locals: App.Locals,
  next: () => Promise<Response>,
): Promise<Outcome> {
  // Abuse protection for the expensive/unauthenticated surfaces. The policy
  // lives in `lib/security/rateLimit.ts`; this only decides that a matched
  // request is checked before anything does work.
  const bucket = rateLimitBucketFor(request)
  if (bucket) {
    const { env } = await import('cloudflare:workers')
    const limited = await enforceRateLimit(env.SESSION, request, bucket)
    if (limited) return { response: limited, accessEmail: null }
  }

  // A holder object rather than a plain `let`: TypeScript narrows a `let`
  // initialised to null and does not see the callback assigning it later.
  const identity: { email: string | null } = { email: null }
  const onVerified: AdminGateOptions['onVerified'] = (verified: AccessIdentity) => {
    identity.email = verified.email
  }

  const refused = await adminGate(request, url.pathname, {
    dev: import.meta.env.DEV,
    loadConfig: async () => {
      const { env } = await import('cloudflare:workers')
      return { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD }
    },
    onVerified,
  })
  if (refused) return { response: refused, accessEmail: identity.email }

  // Set before the route runs, so an admin handler can attribute its write.
  // A client cannot supply this: it is written here from a verified token.
  if (isAdminPath(url.pathname)) {
    locals.adminActor = identity.email ?? (import.meta.env.DEV ? 'dev' : null)
  }

  return { response: await next(), accessEmail: identity.email }
}

/**
 * One row per successful privileged write, decided by the pure
 * `adminAuditEntry` (which is where "GET and public writes are not audited"
 * is pinned by tests).
 *
 * Failure is swallowed on purpose: the action already happened, and turning a
 * successful admin write into a 500 because the log insert failed would invite
 * a retry that performs it twice.
 */
async function recordAdminWrite(
  request: Request,
  pathname: string,
  { response, accessEmail }: Outcome,
): Promise<void> {
  const entry = adminAuditEntry({
    method: request.method,
    pathname,
    status: response.status,
    actor: accessEmail ?? (import.meta.env.DEV ? 'dev' : null),
  })
  if (!entry) return

  try {
    const { env } = await import('cloudflare:workers')
    await writeAdminAudit(env.DB, entry)
  } catch (error) {
    console.warn('[audit] could not record admin write', error)
  }
}
