import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { clickShortLink } from '../../lib/growth/links'

export const prerender = false

// F-105: /go/<code>. The path names a row, never a URL -- the Location below
// comes from the stored, validated target, which is what makes this not an
// open redirect. 302 rather than 301: the owner can retarget the code, and a
// permanent redirect cached by a browser would keep sending people to the old
// place with no way to fix it.
export const GET: APIRoute = async ({ params }) => {
  const result = await clickShortLink(env.DB, params.code ?? '')

  if (!result) {
    return new Response('No such link.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  }

  return new Response(null, {
    status: 302,
    headers: {
      location: result.location,
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    },
  })
}
