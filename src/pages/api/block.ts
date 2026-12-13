import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../lib/auth/session'
import {
  handleBlockProfile,
  handleListBlocks,
  handleUnblockProfile,
} from '../../lib/api/moderation'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListBlocks(env.DB, request, sessionConfigFromEnv(env))

export const POST: APIRoute = ({ request }) =>
  handleBlockProfile(env.DB, request, sessionConfigFromEnv(env))

// DELETE carries `{ handle }` like POST does; fetch has no problem with a body
// on DELETE and it keeps one parser for both.
export const DELETE: APIRoute = ({ request }) =>
  handleUnblockProfile(env.DB, request, sessionConfigFromEnv(env))
