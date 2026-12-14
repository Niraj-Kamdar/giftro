import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import {
  handleComposeNewsletter,
  handleNewsletterSummary,
} from '../../../../lib/api/notification'

export const prerender = false

// Access-gated by the middleware. `locals.adminActor` is the verified Access
// identity, never something the request supplied.
export const GET: APIRoute = () => handleNewsletterSummary(env.DB)

export const POST: APIRoute = ({ request, locals, url }) =>
  handleComposeNewsletter(env.DB, request, locals.adminActor, url.origin)
