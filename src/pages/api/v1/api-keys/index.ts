import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleCreateApiKey, handleListApiKeys } from '../../../../lib/api/apiKey'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListApiKeys(env.DB, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ request }) =>
  handleCreateApiKey(env.DB, request, sessionConfigFromEnv(env))
