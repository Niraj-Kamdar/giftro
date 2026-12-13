import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetProfileAnalytics } from '../../../../lib/analytics/handler'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'

export const prerender = false

// Owner-only aggregates. The handler verifies the session cookie and ownership
// -- there is no public read of these numbers, by design.
export const GET: APIRoute = ({ params, request }) =>
  handleGetProfileAnalytics(env.DB, params.handle!, request, sessionConfigFromEnv(env))
