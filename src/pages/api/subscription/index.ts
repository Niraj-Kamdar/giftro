import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleGetSubscription } from '../../../lib/subscription/api'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleGetSubscription(env.DB, request, sessionConfigFromEnv(env))
