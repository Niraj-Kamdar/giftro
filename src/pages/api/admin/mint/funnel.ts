import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleAdminGetMintFunnel } from '../../../../lib/api/mint'

export const prerender = false

// Reached only through the Access-gated /api/admin prefix (middleware).
export const GET: APIRoute = ({ url }) => handleAdminGetMintFunnel(env.DB, url)
