import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListAdminAudit } from '../../../../lib/api/moderation'

export const prerender = false

export const GET: APIRoute = ({ url }) => handleListAdminAudit(env.DB, url)
