import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { mintConfigFromEnv } from '../../../lib/mint/config'
import { handleVerifySubscriptionPayment } from '../../../lib/subscription/api'

export const prerender = false

// Verifies the signed transfer against the chain before applying the plan.
export const POST: APIRoute = ({ request }) =>
  handleVerifySubscriptionPayment(env.DB, request, sessionConfigFromEnv(env), {
    config: mintConfigFromEnv(env),
  })
