import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleOembed } from '../../lib/embed/oembed'

export const prerender = false

// oEmbed discovery target for sheets. GET only, public and read-only.
export const GET: APIRoute = ({ request }) => handleOembed(env.DB, request)
