import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import {
  handleDeleteProfile,
  handleGetProfile,
  handlePatchProfile,
} from '../../../lib/api/profile'
import { waitUntilFrom } from '../../../lib/webhook/deliver'

export const prerender = false

export const GET: APIRoute = ({ params }) => handleGetProfile(env.DB, params.handle!)

export const PATCH: APIRoute = ({ params, request, locals }) =>
  handlePatchProfile(env.DB, params.handle!, request, sessionConfigFromEnv(env), {
    waitUntil: waitUntilFrom(locals as { cfContext?: ExecutionContext }),
  })

export const DELETE: APIRoute = ({ params, request }) =>
  handleDeleteProfile(env.DB, params.handle!, request, sessionConfigFromEnv(env))
