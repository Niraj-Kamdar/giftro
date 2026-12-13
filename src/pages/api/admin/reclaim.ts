import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleReclaim, handleReclaimPreview } from '../../../lib/api/moderation'

export const prerender = false

export const GET: APIRoute = ({ url }) => handleReclaimPreview(env.DB, url)

export const POST: APIRoute = ({ request, locals }) =>
  handleReclaim(env.DB, request, locals.adminActor ?? null)
