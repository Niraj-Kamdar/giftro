import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleRsvpEvent } from '../../../../lib/api/event'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleRsvpEvent(env.DB, params.id!, request, sessionConfigFromEnv(env))
