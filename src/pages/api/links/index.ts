import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleCreateLink, handleListLinks } from '../../../lib/growth/handlers'

export const prerender = false

// F-105: the owner manages their own short links. Both handlers resolve the
// profile from the session, so there is no handle to spoof in the path.
export const GET: APIRoute = ({ request }) =>
  handleListLinks(env.DB, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ request }) =>
  handleCreateLink(env.DB, request, sessionConfigFromEnv(env))
