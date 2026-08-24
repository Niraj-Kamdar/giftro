import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListProfiles } from '../../../lib/api/profile'

export const prerender = false

export const GET: APIRoute = ({ url }) => handleListProfiles(env.DB, url)
