import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleCheckHandle } from '../../../lib/api/search'

export const prerender = false

export const GET: APIRoute = ({ params }) => handleCheckHandle(env.DB, params.handle!)
