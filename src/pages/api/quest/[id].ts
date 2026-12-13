import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleDeleteQuest, handleGetQuest, handlePatchQuest } from '../../../lib/api/quest'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleGetQuest(env.DB, params.id!, request, sessionConfigFromEnv(env))

export const PATCH: APIRoute = ({ params, request }) =>
  handlePatchQuest(env.DB, params.id!, request, sessionConfigFromEnv(env))

export const DELETE: APIRoute = ({ params, request }) =>
  handleDeleteQuest(env.DB, params.id!, request, sessionConfigFromEnv(env))
