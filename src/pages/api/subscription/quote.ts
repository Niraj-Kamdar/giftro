import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { mintConfigFromEnv } from '../../../lib/mint/config'
import { handleQuoteSubscription } from '../../../lib/subscription/api'

export const prerender = false

// Creates a PENDING_PAYMENT record and a server-priced SOL quote. No plan
// changes here: only a verified transfer can do that.
export const POST: APIRoute = ({ request }) =>
  handleQuoteSubscription(env.DB, request, sessionConfigFromEnv(env), {
    config: mintConfigFromEnv(env),
  })
