import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleCreateQuest, handleListQuests } from '../../../../lib/api/quest'

export const prerender = false

export const GET: APIRoute = ({ params }) => handleListQuests(env.DB, params.handle!)

export const POST: APIRoute = ({ params, request }) =>
  handleCreateQuest(env.DB, params.handle!, request, sessionConfigFromEnv(env))
