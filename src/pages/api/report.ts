import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../lib/auth/session'
import { handleCreateReport } from '../../lib/api/moderation'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleCreateReport(env.DB, request, sessionConfigFromEnv(env))
