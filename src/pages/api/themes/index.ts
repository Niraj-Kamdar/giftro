import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleListThemes } from '../../../lib/growth/handlers'

export const prerender = false

// F-107: every theme with this profile's status. The catalog itself is code;
// this only attaches ownership.
export const GET: APIRoute = ({ request }) =>
  handleListThemes(env.DB, request, sessionConfigFromEnv(env))
