import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { buildProfileJsonFeed, listProfileFeedItems } from '../../lib/feed/profiles'

export const prerender = false

export const GET: APIRoute = async ({ site, url }) => {
  const items = await listProfileFeedItems(env.DB)
  const origin = site?.origin ?? url.origin

  return new Response(buildProfileJsonFeed(items, { site: origin, feedPath: '/profiles/feed.json' }), {
    headers: {
      'content-type': 'application/feed+json; charset=utf-8',
      'cache-control': 'public, max-age=300, s-maxage=3600',
    },
  })
}
