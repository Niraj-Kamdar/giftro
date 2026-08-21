import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetOgImage } from '../../../lib/api/og'
import { normalizeHandle } from '../../../lib/validation/handle'

export const prerender = false

// `.png` is in the filename so the route serves `/api/og/<handle>.png` — the
// same reasoning as `/api/metadata/<id>.json`: an unfurler is happier with a
// URL that ends in the extension it's about to fetch.
export const GET: APIRoute = ({ params, request }) =>
  handleGetOgImage(env.DB, normalizeHandle(params.handle ?? ''), request, (url) =>
    env.ASSETS.fetch(url),
  )
