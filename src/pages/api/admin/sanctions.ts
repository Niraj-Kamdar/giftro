import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleAddSanctions, handleListSanctions } from '../../../lib/api/moderation'

export const prerender = false

export const GET: APIRoute = () => handleListSanctions(env.DB)

export const POST: APIRoute = ({ request, locals }) =>
  handleAddSanctions(env.DB, request, locals.adminActor ?? null)
