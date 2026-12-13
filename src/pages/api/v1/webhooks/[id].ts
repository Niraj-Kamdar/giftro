import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleDeleteWebhook } from '../../../../lib/webhook/api'

export const prerender = false

export const DELETE: APIRoute = ({ params, request }) =>
  handleDeleteWebhook(env.DB, params.id!, request, sessionConfigFromEnv(env))
