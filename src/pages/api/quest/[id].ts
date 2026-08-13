import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleDeleteQuest, handleGetQuest, handlePatchQuest } from '../../../lib/api/quest'

export const prerender = false

export const GET: APIRoute = ({ params }) => handleGetQuest(env.DB, params.id!)

export const PATCH: APIRoute = ({ params, request }) =>
  handlePatchQuest(env.DB, params.id!, request)

export const DELETE: APIRoute = ({ params }) => handleDeleteQuest(env.DB, params.id!)
