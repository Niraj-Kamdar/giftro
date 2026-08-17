import type { APIRoute } from 'astro'
import { handleLogout } from '../../../lib/api/session'

export const prerender = false

export const POST: APIRoute = ({ request }) => handleLogout(request)
