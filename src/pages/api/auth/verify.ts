import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleVerify } from '../../../lib/api/session'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleVerify(env.DB, request, sessionConfigFromEnv(env), env.SESSION)
