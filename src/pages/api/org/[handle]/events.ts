import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleCreateEvent, handleListOrgEvents } from '../../../../lib/api/event'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleListOrgEvents(env.DB, params.handle!, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ params, request }) =>
  handleCreateEvent(env.DB, params.handle!, request, sessionConfigFromEnv(env))
