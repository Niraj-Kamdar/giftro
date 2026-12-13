import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleAddReportEvidence } from '../../../../../../lib/api/moderation'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleAddReportEvidence(env.DB, params.id!, request)
