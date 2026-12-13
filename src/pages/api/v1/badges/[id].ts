import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleV1GetBadge } from '../../../../lib/api/apiKeyV1'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleV1GetBadge(env.DB, params.id!, request, { kv: env.SESSION })
