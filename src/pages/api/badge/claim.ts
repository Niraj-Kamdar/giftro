import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleClaimBadgeByCode } from '../../../lib/api/badge'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleClaimBadgeByCode(env.DB, request, sessionConfigFromEnv(env))
