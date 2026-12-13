import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListContests } from '../../../../lib/api/vouch'

export const prerender = false

export const GET: APIRoute = ({ url }) => handleListContests(env.DB, url)
