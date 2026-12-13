import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleV1ListOrgs } from '../../../../lib/api/apiKeyV1'

export const prerender = false

export const GET: APIRoute = ({ request }) => handleV1ListOrgs(env.DB, request, { kv: env.SESSION })
