import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleListSessions } from '../../../../lib/api/session'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListSessions(request, sessionConfigFromEnv(env))
