import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListOrgRequests } from '../../../lib/api/orgRequest'

export const prerender = false

export const GET: APIRoute = ({ url }) => handleListOrgRequests(env.DB, url)
