import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { privyConfigFromEnv } from '../../../lib/auth/privy'
import { handleGetSession } from '../../../lib/api/auth'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleGetSession(env.DB, request, privyConfigFromEnv(env))
