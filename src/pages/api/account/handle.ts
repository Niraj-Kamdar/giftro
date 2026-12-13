import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleRenameHandle } from '../../../lib/api/account'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleRenameHandle(env.DB, request, sessionConfigFromEnv(env))
