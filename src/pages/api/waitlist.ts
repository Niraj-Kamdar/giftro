import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleCreateWaitlist } from '../../lib/growth/handlers'

export const prerender = false

// Public capture: the handler validates the contact, rate-limits per client
// through SESSION KV, and stores nothing else.
export const POST: APIRoute = ({ request }) => handleCreateWaitlist(env.DB, request, env.SESSION)
