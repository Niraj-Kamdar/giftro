import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleDeleteSavedSearch } from '../../../lib/api/search'

export const prerender = false

export const DELETE: APIRoute = ({ params, request }) =>
  handleDeleteSavedSearch(env.DB, params.id!, request, sessionConfigFromEnv(env))
