import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import {
  handleAdminListFeatured,
  handleAdminUpsertFeatured,
} from '../../../lib/growth/handlers'

export const prerender = false

// Behind Cloudflare Access, enforced by src/middleware.ts for /api/admin/*.
export const GET: APIRoute = () => handleAdminListFeatured(env.DB)

export const POST: APIRoute = ({ request }) => handleAdminUpsertFeatured(env.DB, request)
