import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleUnsubscribeNewsletter } from '../../../lib/api/notification'

export const prerender = false

// The unsubscribe token is long-lived by design (every issue links it), so the
// only guard needed is that the row it names exists.
export const POST: APIRoute = ({ request }) => handleUnsubscribeNewsletter(env.DB, request)
