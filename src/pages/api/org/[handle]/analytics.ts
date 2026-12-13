import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleGetOrgAnalytics } from '../../../../lib/api/badge'

export const prerender = false

// Org members only. The handler re-checks the session and membership -- the
// console hiding the tab would not be a gate.
export const GET: APIRoute = ({ params, request }) =>
  handleGetOrgAnalytics(env.DB, params.handle!, request, sessionConfigFromEnv(env))
