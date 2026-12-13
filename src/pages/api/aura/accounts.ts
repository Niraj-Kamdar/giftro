import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleListAuraAccounts } from '../../../lib/api/aura'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListAuraAccounts(env.DB, request, sessionConfigFromEnv(env))
