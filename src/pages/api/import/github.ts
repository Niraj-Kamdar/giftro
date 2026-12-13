import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleGitHubImport } from '../../../lib/onboarding/import'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleGitHubImport(request, sessionConfigFromEnv(env))
