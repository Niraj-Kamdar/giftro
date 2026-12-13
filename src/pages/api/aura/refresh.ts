import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleRefreshAura } from '../../../lib/api/aura'

export const prerender = false

// Rate-limited by the `aura:refresh` bucket in `lib/security/rateLimit.ts`:
// each refresh spends the deployment's shared, unauthenticated GitHub quota.
export const POST: APIRoute = ({ request }) =>
  handleRefreshAura(env.DB, request, sessionConfigFromEnv(env))
