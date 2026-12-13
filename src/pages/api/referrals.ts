import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../lib/auth/session'
import { handleReferralSummary } from '../../lib/growth/handlers'

export const prerender = false

// F-103: the owner's own code and count. Session-gated; the profile is
// resolved from the wallet, never from a query parameter.
export const GET: APIRoute = ({ request }) =>
  handleReferralSummary(env.DB, request, sessionConfigFromEnv(env))
