import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handleListOwnedAssets } from '../../../lib/api/assets'
import { mintConfigFromEnv } from '../../../lib/mint/config'

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  handleListOwnedAssets(env.DB, request, sessionConfigFromEnv(env), mintConfigFromEnv(env))
