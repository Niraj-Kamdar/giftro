import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleRequestRecovery } from '../../../lib/api/recovery'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleRequestRecovery(env.DB, request, sessionConfigFromEnv(env))
