import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleV1ListProfiles } from '../../../../lib/api/apiKeyV1'

export const prerender = false

export const GET: APIRoute = ({ request }) => handleV1ListProfiles(env.DB, request, { kv: env.SESSION })
