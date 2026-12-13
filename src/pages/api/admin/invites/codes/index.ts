import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleCreateInviteCode } from '../../../../../lib/api/invite'

export const prerender = false

export const POST: APIRoute = ({ request, locals }) =>
  handleCreateInviteCode(env.DB, request, locals.adminActor)
