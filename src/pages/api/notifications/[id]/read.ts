import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleMarkNotificationRead } from '../../../../lib/api/notification'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleMarkNotificationRead(env.DB, params.id!, request, sessionConfigFromEnv(env))
