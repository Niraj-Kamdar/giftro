import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleCreatePartnerRequest } from '../../lib/api/partner'

export const prerender = false

export const POST: APIRoute = ({ request }) => handleCreatePartnerRequest(env.DB, request)
