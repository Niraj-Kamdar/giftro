import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleCheckinEvent } from '../../../../lib/api/event'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleCheckinEvent(env.DB, params.id!, request, sessionConfigFromEnv(env))
