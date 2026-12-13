import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleRevokeInviteCode } from '../../../../../lib/api/invite'

export const prerender = false

export const DELETE: APIRoute = ({ params }) => handleRevokeInviteCode(env.DB, params.id!)
