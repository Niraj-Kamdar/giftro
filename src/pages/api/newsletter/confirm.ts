import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleConfirmNewsletter } from '../../../lib/api/notification'

export const prerender = false

// The token is the credential; the UPDATE that spends it is guarded on hash,
// status and expiry.
export const POST: APIRoute = ({ request }) => handleConfirmNewsletter(env.DB, request)
