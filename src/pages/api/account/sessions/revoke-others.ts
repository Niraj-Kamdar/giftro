import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleRevokeOtherSessions } from '../../../../lib/api/session'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleRevokeOtherSessions(request, sessionConfigFromEnv(env))
