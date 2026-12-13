import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleMarkAllNotificationsRead } from '../../../lib/api/notification'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleMarkAllNotificationsRead(env.DB, request, sessionConfigFromEnv(env))
