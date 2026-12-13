import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleSetOrgVerified } from '../../../../../lib/api/badge'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleSetOrgVerified(env.DB, params.id!, request)
