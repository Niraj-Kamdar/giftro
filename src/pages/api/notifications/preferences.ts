import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import {
  handleGetNotificationPreference,
  handleUpdateNotificationPreference,
} from '../../../lib/api/notification'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleGetNotificationPreference(env.DB, request, sessionConfigFromEnv(env))

export const PATCH: APIRoute = ({ request }) =>
  handleUpdateNotificationPreference(env.DB, request, sessionConfigFromEnv(env))
