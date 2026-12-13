import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handlePurchaseTheme } from '../../../../lib/growth/handlers'

export const prerender = false

// Creates a PENDING_PAYMENT record only -- no payment is taken or faked here.
export const POST: APIRoute = ({ params, request }) =>
  handlePurchaseTheme(env.DB, params.id!, request, sessionConfigFromEnv(env))
