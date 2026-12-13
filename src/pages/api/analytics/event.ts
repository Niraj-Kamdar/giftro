import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleRecordAnalyticsEvent } from '../../../lib/analytics/handler'

export const prerender = false

// The beacon target. POST only: this writes, and a GET would be precached and
// prefetched by browsers that never render the sheet.
export const POST: APIRoute = ({ request }) =>
  handleRecordAnalyticsEvent(env.DB, request, env, { dev: import.meta.env.DEV })
