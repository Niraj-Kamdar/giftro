import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleCreatePurchase, handleListPurchases } from '../../../lib/api/vouch'
import { mintConfigFromEnv } from '../../../lib/mint/config'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListPurchases(env.DB, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ request }) =>
  handleCreatePurchase(env.DB, request, sessionConfigFromEnv(env), {
    config: mintConfigFromEnv(env),
  })
