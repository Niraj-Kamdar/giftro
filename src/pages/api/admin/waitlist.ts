import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleAdminListWaitlist } from '../../../lib/growth/handlers'

export const prerender = false

// F-114: the list an admin can read. No email is sent from anywhere in this
// feature -- the row is the whole record.
export const GET: APIRoute = ({ url }) => handleAdminListWaitlist(env.DB, url)
