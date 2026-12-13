import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../lib/auth/session'
import { handleBatchIssueBadges } from '../../../../../lib/api/badge'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleBatchIssueBadges(env.DB, params.handle!, request, sessionConfigFromEnv(env))
