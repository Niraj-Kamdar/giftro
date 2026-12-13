import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetMedia } from '../../lib/api/media'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleGetMedia(env.MEDIA, params.key ?? '', request, env.IMAGES)
