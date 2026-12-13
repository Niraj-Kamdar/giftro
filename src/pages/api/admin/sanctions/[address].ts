import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleRemoveSanctions } from '../../../../lib/api/moderation'

export const prerender = false

export const DELETE: APIRoute = ({ params }) => handleRemoveSanctions(env.DB, params.address!)
