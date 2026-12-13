import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListFeatured } from '../../lib/growth/handlers'

export const prerender = false

// F-106: the public strip. Active rows only; the label (FEATURED/SPONSORED)
// travels with each entry so the UI cannot forget it.
export const GET: APIRoute = () => handleListFeatured(env.DB)
