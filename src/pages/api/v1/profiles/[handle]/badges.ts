import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleV1ProfileBadges } from '../../../../../lib/api/apiKeyV1'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleV1ProfileBadges(env.DB, params.handle!, request, { kv: env.SESSION })
