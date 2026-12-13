import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../lib/auth/session'
import { handleListBadgeAudit } from '../../../../../lib/api/badge'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleListBadgeAudit(env.DB, params.handle!, request, sessionConfigFromEnv(env))
