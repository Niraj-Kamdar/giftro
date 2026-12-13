import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleExportAccount } from '../../../lib/api/account'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleExportAccount(env.DB, request, sessionConfigFromEnv(env))
