import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleInviteStatus } from '../../../lib/api/invite'

export const prerender = false

export const GET: APIRoute = () => handleInviteStatus(env.DB)
