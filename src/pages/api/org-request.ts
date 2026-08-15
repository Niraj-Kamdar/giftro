import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { privyConfigFromEnv } from '../../lib/auth/privy'
import { handleCreateOrgRequest } from '../../lib/api/orgRequest'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleCreateOrgRequest(env.DB, request, privyConfigFromEnv(env))
