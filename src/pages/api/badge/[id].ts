import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetBadge } from '../../../lib/api/badge'

export const prerender = false

export const GET: APIRoute = ({ params }) => handleGetBadge(env.DB, params.id!)
