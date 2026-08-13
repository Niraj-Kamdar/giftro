import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import {
  handleDeleteProfile,
  handleGetProfile,
  handlePatchProfile,
} from '../../../lib/api/profile'

export const prerender = false

export const GET: APIRoute = ({ params }) => handleGetProfile(env.DB, params.handle!)

export const PATCH: APIRoute = ({ params, request }) =>
  handlePatchProfile(env.DB, params.handle!, request)

export const DELETE: APIRoute = ({ params }) => handleDeleteProfile(env.DB, params.handle!)
