import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleDecideReport } from '../../../../../lib/api/moderation'

export const prerender = false

export const POST: APIRoute = ({ params, request, locals }) =>
  handleDecideReport(env.DB, params.id!, request, locals.adminActor ?? null)
