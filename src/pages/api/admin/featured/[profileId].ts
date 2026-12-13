import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import {
  handleAdminRemoveFeatured,
  handleAdminUpdateFeatured,
} from '../../../../lib/growth/handlers'

export const prerender = false

export const PATCH: APIRoute = ({ params, request }) =>
  handleAdminUpdateFeatured(env.DB, params.profileId!, request)

export const DELETE: APIRoute = ({ params }) =>
  handleAdminRemoveFeatured(env.DB, params.profileId!)
