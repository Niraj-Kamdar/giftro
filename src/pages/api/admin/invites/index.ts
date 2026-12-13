import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleCreateInviteWave, handleListInvites } from '../../../../lib/api/invite'

export const prerender = false

export const GET: APIRoute = () => handleListInvites(env.DB)

export const POST: APIRoute = ({ request, locals }) =>
  handleCreateInviteWave(env.DB, request, locals.adminActor)
