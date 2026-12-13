import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleListBadgeDisputes } from '../../../lib/api/badgeMint'

export const prerender = false

export const GET: APIRoute = ({ url }) => handleListBadgeDisputes(env.DB, url)
