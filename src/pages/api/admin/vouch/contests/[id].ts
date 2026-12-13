import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleDecideContest } from '../../../../../lib/api/vouch'

export const prerender = false

export const POST: APIRoute = ({ params, request, locals }) =>
  handleDecideContest(env.DB, params.id!, request, locals.adminActor ?? null)
