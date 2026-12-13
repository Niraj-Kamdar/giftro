import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleResolveCycle } from '../../../../../../lib/api/vouch'

export const prerender = false

export const POST: APIRoute = ({ params, locals }) =>
  handleResolveCycle(env.DB, params.id!, locals.adminActor ?? null)
