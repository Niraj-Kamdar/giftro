import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListReports } from '../../../../lib/api/moderation'

export const prerender = false

export const GET: APIRoute = ({ url }) => handleListReports(env.DB, url)
