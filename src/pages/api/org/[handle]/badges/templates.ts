import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../lib/auth/session'
import {
  handleCreateBadgeTemplate,
  handleListBadgeTemplates,
} from '../../../../../lib/api/badge'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleListBadgeTemplates(env.DB, params.handle!, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ params, request }) =>
  handleCreateBadgeTemplate(env.DB, params.handle!, request, sessionConfigFromEnv(env))
