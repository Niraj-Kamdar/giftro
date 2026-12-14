import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../lib/auth/session'
import { handleVerifyPurchase } from '../../../../../lib/api/vouch'
import { mintConfigFromEnv } from '../../../../../lib/mint/config'

export const prerender = false

// Proves the signed transfer against the chain, then applies the purchase.
export const POST: APIRoute = ({ params, request }) =>
  handleVerifyPurchase(env.DB, params.id!, request, sessionConfigFromEnv(env), {
    config: mintConfigFromEnv(env),
  })
