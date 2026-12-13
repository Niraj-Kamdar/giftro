import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleListNotifications } from '../../../lib/api/notification'

export const prerender = false

export const GET: APIRoute = ({ request, url }) =>
  handleListNotifications(env.DB, request, sessionConfigFromEnv(env), url)
