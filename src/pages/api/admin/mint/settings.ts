import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleAdminGetMintSettings, handleAdminUpdateMintSettings } from '../../../../lib/api/mint'

export const prerender = false

// Reached only through the Access-gated /api/admin prefix (middleware).
export const GET: APIRoute = () => handleAdminGetMintSettings(env.DB)

export const PUT: APIRoute = ({ request }) => handleAdminUpdateMintSettings(env.DB, request)
