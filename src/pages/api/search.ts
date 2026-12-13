import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../lib/auth/session'
import { handleSearchProfiles } from '../../lib/api/search'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleSearchProfiles(env.DB, request, sessionConfigFromEnv(env))
