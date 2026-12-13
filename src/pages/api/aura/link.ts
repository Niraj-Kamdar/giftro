import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleLinkAura } from '../../../lib/api/aura'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleLinkAura(env.DB, request, sessionConfigFromEnv(env))
