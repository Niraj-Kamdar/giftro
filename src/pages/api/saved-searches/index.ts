import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleCreateSavedSearch, handleListSavedSearches } from '../../../lib/api/search'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListSavedSearches(env.DB, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ request }) =>
  handleCreateSavedSearch(env.DB, request, sessionConfigFromEnv(env))
