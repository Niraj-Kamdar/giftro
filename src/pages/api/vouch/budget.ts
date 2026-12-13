import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleGetBudget } from '../../../lib/api/vouch'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleGetBudget(env.DB, request, sessionConfigFromEnv(env))
