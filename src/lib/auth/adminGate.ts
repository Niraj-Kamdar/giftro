/**
 * The admin gate's decision, separated from Astro so it is testable.
 *
 * `src/middleware.ts` stays a thin wrapper: it decides when there is a Worker
 * environment to read and calls this. Everything that can be got wrong —
 * which paths are admin, failing closed when unconfigured, refusing a request
 * with no token, and answering JSON for the API but text for the page — lives
 * here and is pinned by `test/unit/admin-gate.test.ts`.
 *
 * The token is *verified*, never merely read: Access runs on the zone, but the
 * same Worker answers on `*.workers.dev` where nothing runs in front of it, so
 * a presence check would be no gate at all. See `access.ts`.
 */

import {
  readAccessToken,
  verifyAccessJwt,
  type AccessConfig,
  type AccessIdentity,
} from './access'

export type AdminGateOptions = {
  /** Astro dev has no Cloudflare account in front of it; the project runs without one. */
  dev: boolean
  /**
   * Loaded lazily, and only for an admin path in a non-dev request: this module
   * is also evaluated while prerendering static pages at build time, where there
   * is no Worker environment to read.
   */
  loadConfig: () => Promise<AccessConfig>
  /** Injectable so tests need neither a real team nor real keys; defaults to RS256. */
  verify?: (token: string, config: AccessConfig) => Promise<AccessIdentity | null>
}

export const ADMIN_PREFIXES = ['/admin', '/api/admin']

export function isAdminPath(pathname: string): boolean {
  return ADMIN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

/**
 * `null` means the request may continue; a `Response` is the refusal to send.
 * A refusal is JSON under `/api/` because the admin client parses it, and text
 * elsewhere because it is a page a person is looking at.
 */
export function forbidden(pathname: string, message: string): Response {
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

export async function adminGate(
  request: Request,
  pathname: string,
  options: AdminGateOptions,
): Promise<Response | null> {
  if (!isAdminPath(pathname)) return null
  if (options.dev) return null

  const config = await options.loadConfig()
  const teamDomain: string = config.teamDomain
  const aud: string = config.aud

  // Fails closed. An unconfigured deployment refuses every admin request
  // rather than serving the queue to the internet while somebody gets round to
  // setting Access up.
  if (!teamDomain || !aud) {
    return forbidden(pathname, 'The admin area is not configured on this deployment.')
  }

  const token = readAccessToken(request)
  const verify = options.verify ?? verifyAccessJwt
  const identity = token ? await verify(token, { teamDomain, aud }) : null

  if (!identity) return forbidden(pathname, 'Not signed in to the admin area.')

  return null
}
