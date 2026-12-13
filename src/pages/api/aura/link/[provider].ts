import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleUnlinkAura } from '../../../../lib/api/aura'

export const prerender = false

export const DELETE: APIRoute = ({ params, request }) =>
  handleUnlinkAura(env.DB, request, sessionConfigFromEnv(env), params.provider ?? '')
