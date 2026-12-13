import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleAdminDecideBadgeDispute } from '../../../../lib/api/badgeMint'

export const prerender = false

export const POST: APIRoute = ({ params, request, locals }) =>
  handleAdminDecideBadgeDispute(env.DB, params.id!, request, locals.adminActor ?? null)
