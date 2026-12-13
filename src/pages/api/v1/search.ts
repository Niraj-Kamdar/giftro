import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleV1Search } from '../../../lib/api/apiKeyV1'

export const prerender = false

export const GET: APIRoute = ({ request }) => handleV1Search(env.DB, request, { kv: env.SESSION })
