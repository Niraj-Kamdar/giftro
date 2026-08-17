// The dice button: a random claimed sheet, or /new when nobody has claimed
// one yet. SSR, so the pick is made per request rather than baked into the
// build — and never cached, since the same click twice should not land on the
// same handle.
export const prerender = false

import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'

export const GET: APIRoute = async () => {
  const row = await env.DB
    .prepare('SELECT handle FROM profile ORDER BY RANDOM() LIMIT 1')
    .first<{ handle: string }>()

  return new Response(null, {
    status: 302,
    headers: {
      Location: row ? `/${row.handle}` : '/new',
      'Cache-Control': 'no-store',
    },
  })
}
