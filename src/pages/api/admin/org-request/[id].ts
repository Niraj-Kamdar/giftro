import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleDecideOrgRequest } from '../../../../lib/api/orgRequest'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleDecideOrgRequest(env.DB, params.id!, request)
