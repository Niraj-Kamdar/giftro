import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { privyConfigFromEnv } from '../../../lib/auth/privy'
import { handleDeleteQuest, handleGetQuest, handlePatchQuest } from '../../../lib/api/quest'

export const prerender = false

export const GET: APIRoute = ({ params }) => handleGetQuest(env.DB, params.id!)

export const PATCH: APIRoute = ({ params, request }) =>
  handlePatchQuest(env.DB, params.id!, request, privyConfigFromEnv(env))

export const DELETE: APIRoute = ({ params, request }) =>
  handleDeleteQuest(env.DB, params.id!, request, privyConfigFromEnv(env))
