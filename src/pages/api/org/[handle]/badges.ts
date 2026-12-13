import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleIssueBadge, handleListIssuedBadges } from '../../../../lib/api/badge'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleListIssuedBadges(env.DB, params.handle!, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ params, request }) =>
  handleIssueBadge(env.DB, params.handle!, request, sessionConfigFromEnv(env))
