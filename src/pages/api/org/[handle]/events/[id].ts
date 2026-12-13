import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../lib/auth/session'
import { handleCancelEvent, handleUpdateEvent } from '../../../../../lib/api/event'

export const prerender = false

export const PATCH: APIRoute = ({ params, request }) =>
  handleUpdateEvent(env.DB, params.handle!, params.id!, request, sessionConfigFromEnv(env))

export const DELETE: APIRoute = ({ params, request }) =>
  handleCancelEvent(env.DB, params.handle!, params.id!, request, sessionConfigFromEnv(env))
