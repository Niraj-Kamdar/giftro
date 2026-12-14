import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../lib/auth/session'
import { handleGetOrgAccess } from '../../../../lib/api/badge'
import { mintConfigFromEnv } from '../../../../lib/mint/config'

export const prerender = false

export const GET: APIRoute = ({ params, request }) =>
  handleGetOrgAccess(
    env.DB,
    params.handle!,
    request,
    sessionConfigFromEnv(env),
    mintConfigFromEnv(env)?.cluster ?? null,
  )
