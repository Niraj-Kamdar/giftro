import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { findEventWithOrg } from '../../../lib/db/event'
import { buildEventCalendar } from '../../../lib/event/calendar'

// F-072: one event as a real VCALENDAR file. Static content for a given event,
// so it may be cached briefly at the edge.
export const prerender = false

export const GET: APIRoute = async ({ params, url }) => {
  const event = await findEventWithOrg(env.DB, params.id ?? '')
  if (!event) return new Response('No such event.', { status: 404 })

  const calendar = buildEventCalendar(
    event,
    { handle: event.orgHandle, displayName: event.orgDisplayName },
    url.origin,
  )

  return new Response(calendar, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': `attachment; filename="giftro-${event.slug}.ics"`,
      'cache-control': 'public, max-age=60',
    },
  })
}
