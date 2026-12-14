import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleMailQueue } from '../../../../lib/api/notification'

export const prerender = false

// Access-gated by the middleware: everything under /api/admin is.
export const GET: APIRoute = () => handleMailQueue(env.DB)
