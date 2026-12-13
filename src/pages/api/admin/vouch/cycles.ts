import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListCycles, handleOpenCycle } from '../../../../lib/api/vouch'

export const prerender = false

export const GET: APIRoute = () => handleListCycles(env.DB)

// `locals.adminActor` is written by the middleware from the verified Access
// token ('dev' under the local bypass), never from the request.
export const POST: APIRoute = ({ locals }) => handleOpenCycle(env.DB, locals.adminActor ?? null)
