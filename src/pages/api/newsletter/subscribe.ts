import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleSubscribeNewsletter } from '../../../lib/api/notification'

export const prerender = false

// Public capture: double opt-in means this only queues a confirmation, and the
// answer never reveals whether the address was already on the list.
export const POST: APIRoute = ({ request }) =>
  handleSubscribeNewsletter(env.DB, request, env.SESSION)
