import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../lib/auth/session'
import { handlePostMint } from '../../../lib/api/mint'
import { mintConfigFromEnv } from '../../../lib/mint/config'

export const prerender = false

export const POST: APIRoute = ({ params, request }) =>
  handlePostMint(
    env.DB,
    params.handle!,
    request,
    sessionConfigFromEnv(env),
    mintConfigFromEnv(env),
  )
