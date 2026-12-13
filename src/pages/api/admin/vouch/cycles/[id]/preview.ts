import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handlePreviewCycle } from '../../../../../../lib/api/vouch'

export const prerender = false

export const GET: APIRoute = ({ params }) => handlePreviewCycle(env.DB, params.id!)
