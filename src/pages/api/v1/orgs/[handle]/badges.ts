import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleV1IssueBadge } from '../../../../../lib/api/badge'
import { waitUntilFrom } from '../../../../../lib/webhook/deliver'

export const prerender = false

export const POST: APIRoute = ({ params, request, locals }) =>
  handleV1IssueBadge(env.DB, params.handle!, request, { kv: env.SESSION }, {
    waitUntil: waitUntilFrom(locals as { cfContext?: ExecutionContext }),
  })
