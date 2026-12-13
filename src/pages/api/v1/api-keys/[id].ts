import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleRevokeApiKey } from '../../../../lib/api/apiKey'

export const prerender = false

export const DELETE: APIRoute = ({ params, request }) =>
  handleRevokeApiKey(env.DB, params.id!, request, sessionConfigFromEnv(env))
