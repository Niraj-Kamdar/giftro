import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleVotesReceived } from '../../../lib/api/vouch'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleVotesReceived(env.DB, request, sessionConfigFromEnv(env))
