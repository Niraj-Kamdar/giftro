import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListPartnerRequests } from '../../../lib/api/partner'

export const prerender = false

export const GET: APIRoute = ({ url }) => handleListPartnerRequests(env.DB, url)
