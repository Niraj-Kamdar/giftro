import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleUpdateEmail } from '../../../lib/onboarding/account'

export const prerender = false

export const PATCH: APIRoute = ({ request }) =>
  handleUpdateEmail(env.DB, request, sessionConfigFromEnv(env))
