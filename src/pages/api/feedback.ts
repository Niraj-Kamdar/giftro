import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleCreateFeedback } from '../../lib/api/feedback'

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  handleCreateFeedback(env.DB, request, env.SESSION)
