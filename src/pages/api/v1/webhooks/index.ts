import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleCreateWebhook, handleListWebhooks } from '../../../../lib/webhook/api'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListWebhooks(env.DB, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ request }) =>
  handleCreateWebhook(env.DB, request, sessionConfigFromEnv(env))
