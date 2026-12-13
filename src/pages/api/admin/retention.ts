import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleRunRetention } from '../../../lib/api/moderation'

export const prerender = false

export const POST: APIRoute = () => handleRunRetention(env.DB)
