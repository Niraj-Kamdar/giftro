import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../lib/auth/session'
import { handleUpload } from '../../lib/api/upload'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleUpload(env.DB, env.MEDIA, request, sessionConfigFromEnv(env))
