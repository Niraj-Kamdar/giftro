import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListOrgsForAdmin } from '../../../lib/api/badge'

export const prerender = false

export const GET: APIRoute = () => handleListOrgsForAdmin(env.DB)
