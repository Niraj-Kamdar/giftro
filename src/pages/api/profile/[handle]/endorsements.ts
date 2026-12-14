import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import {
  handleCreateEndorsement,
  handleListEndorsements,
} from '../../../../lib/api/endorsement'

export const prerender = false

export const GET: APIRoute = ({ params }) => handleListEndorsements(env.DB, params.handle!)

export const POST: APIRoute = ({ params, request }) =>
  handleCreateEndorsement(env.DB, params.handle!, request, sessionConfigFromEnv(env))
