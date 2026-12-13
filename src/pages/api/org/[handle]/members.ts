import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleInviteOrgMember, handleListOrgMembers } from '../../../../lib/api/badge'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleListOrgMembers(env.DB, params.handle!, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ params, request }) =>
  handleInviteOrgMember(env.DB, params.handle!, request, sessionConfigFromEnv(env))
