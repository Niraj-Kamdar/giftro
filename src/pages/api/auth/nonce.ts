import type { APIRoute } from 'astro'
import { handleNonce } from '../../../lib/api/session'

export const prerender = false

export const POST: APIRoute = ({ request }) => handleNonce(request)
