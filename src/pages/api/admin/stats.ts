import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetStats } from '../../../lib/api/stats'

export const prerender = false

export const GET: APIRoute = () => handleGetStats(env.DB)
