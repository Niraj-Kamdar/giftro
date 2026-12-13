import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleDeleteLink, handleUpdateLink } from '../../../lib/growth/handlers'

export const prerender = false

// The id is addressed together with the session's profile id inside the
// handler, so a link belonging to somebody else is a 404, not an edit.
export const PATCH: APIRoute = ({ params, request }) =>
  handleUpdateLink(env.DB, params.id!, request, sessionConfigFromEnv(env))

export const DELETE: APIRoute = ({ params, request }) =>
  handleDeleteLink(env.DB, params.id!, request, sessionConfigFromEnv(env))
