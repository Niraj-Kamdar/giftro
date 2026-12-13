import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { loadWidgetInput } from '../../../lib/growth/widgetData'
import { renderBadgeWidget } from '../../../lib/growth/widget'

// F-111: a self-contained, script-free SVG badge. Public and cacheable: it is
// the same data the public sheet shows, and a widget embedded on somebody's
// site must not need a wallet or a session.
export const prerender = false

export const GET: APIRoute = async ({ params, url }) => {
  const widget = await loadWidgetInput(env.DB, params.handle ?? '', url.origin)

  if (!widget) {
    return new Response('No such giftro.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  }

  return new Response(renderBadgeWidget(widget), {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      // Long enough to be worth embedding, short enough that a level change
      // appears the same day. The edge holds it; the browser revalidates.
      'cache-control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
      'x-content-type-options': 'nosniff',
    },
  })
}
