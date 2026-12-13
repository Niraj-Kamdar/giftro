import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleLinkWallet, handleListWallets } from '../../../../lib/api/wallet'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListWallets(env.DB, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ request }) =>
  handleLinkWallet(env.DB, request, sessionConfigFromEnv(env))
