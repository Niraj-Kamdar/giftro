import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleUnlinkWallet } from '../../../../lib/api/wallet'

export const prerender = false

export const DELETE: APIRoute = ({ params, request }) =>
  handleUnlinkWallet(env.DB, params.address!, request, sessionConfigFromEnv(env))
