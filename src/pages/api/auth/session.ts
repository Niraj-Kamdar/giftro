import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleGetSession } from '../../../lib/api/auth'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleGetSession(env.DB, request, sessionConfigFromEnv(env))
