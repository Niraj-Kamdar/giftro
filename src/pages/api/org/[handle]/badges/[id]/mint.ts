import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../../lib/auth/session'
import { mintConfigFromEnv } from '../../../../../../lib/mint/config'
import { handleGetBadgeMintTarget, handlePostBadgeMint } from '../../../../../../lib/api/badgeMint'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleGetBadgeMintTarget(
    env.DB,
    params.handle!,
    params.id!,
    request,
    sessionConfigFromEnv(env),
    mintConfigFromEnv(env),
  )

export const POST: APIRoute = ({ params, request }) =>
  handlePostBadgeMint(
    env.DB,
    params.handle!,
    params.id!,
    request,
    sessionConfigFromEnv(env),
    mintConfigFromEnv(env),
  )
