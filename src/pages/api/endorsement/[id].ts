import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import {
  handleDeleteEndorsement,
  handleHideEndorsement,
} from '../../../lib/api/endorsement'

export const prerender = false

export const DELETE: APIRoute = ({ params, request }) =>
  handleDeleteEndorsement(env.DB, params.id!, request, sessionConfigFromEnv(env))

export const PATCH: APIRoute = ({ params, request }) =>
  handleHideEndorsement(env.DB, params.id!, request, sessionConfigFromEnv(env))
