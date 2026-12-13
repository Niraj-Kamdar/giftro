import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleOpenBadgeDispute } from '../../../../lib/api/badgeMint'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handleOpenBadgeDispute(env.DB, params.id!, request, sessionConfigFromEnv(env))
