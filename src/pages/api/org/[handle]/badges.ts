import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleIssueBadge, handleListIssuedBadges } from '../../../../lib/api/badge'
import { waitUntilFrom } from '../../../../lib/webhook/deliver'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleListIssuedBadges(env.DB, params.handle!, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ params, request, locals }) =>
  handleIssueBadge(env.DB, params.handle!, request, sessionConfigFromEnv(env), {
    waitUntil: waitUntilFrom(locals as { cfContext?: ExecutionContext }),
  })
