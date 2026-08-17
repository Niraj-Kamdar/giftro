import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../lib/auth/session'
import { handleCreateOrgRequest } from '../../lib/api/orgRequest'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleCreateOrgRequest(env.DB, request, sessionConfigFromEnv(env))
