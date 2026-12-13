import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../lib/auth/session'
import { handleSetPrimaryWallet } from '../../../../../lib/api/wallet'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleSetPrimaryWallet(env.DB, params.address!, request, sessionConfigFromEnv(env))
