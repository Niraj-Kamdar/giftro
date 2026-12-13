import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { sessionConfigFromEnv } from '../../../../../lib/auth/session'
import { handleRemoveOrgMember } from '../../../../../lib/api/badge'

export const prerender = false

export const DELETE: APIRoute = ({ params, request }) =>
  handleRemoveOrgMember(
    env.DB,
    params.handle!,
    params.wallet!,
    request,
    sessionConfigFromEnv(env),
  )
