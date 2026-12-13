import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../../lib/auth/session'
import { handleRotateCheckinCode } from '../../../../../../lib/api/event'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleRotateCheckinCode(env.DB, params.handle!, params.id!, request, sessionConfigFromEnv(env))
