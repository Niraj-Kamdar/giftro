import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleContest } from '../../../lib/api/vouch'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleContest(env.DB, request, sessionConfigFromEnv(env))
