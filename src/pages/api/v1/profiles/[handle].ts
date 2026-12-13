import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleV1GetProfile } from '../../../../lib/api/apiKeyV1'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleV1GetProfile(env.DB, params.handle!, request, { kv: env.SESSION })
