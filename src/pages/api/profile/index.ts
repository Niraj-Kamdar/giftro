import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleCreateProfile } from '../../../lib/api/profile'

export const prerender = false

export const POST: APIRoute = ({ request }) => handleCreateProfile(env.DB, request)
