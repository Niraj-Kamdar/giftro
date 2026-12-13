import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { buildProfileRssFeed, listProfileFeedItems } from '../../lib/feed/profiles'

// Same reason as the blog feeds: the directory changes per request, so this
// cannot be prerendered.
export const prerender = false

export const GET: APIRoute = async ({ site, url }) => {
  const items = await listProfileFeedItems(env.DB)
  const origin = site?.origin ?? url.origin

  return new Response(buildProfileRssFeed(items, { site: origin, feedPath: '/profiles/rss.xml' }), {
    headers: {
      'content-type': 'application/rss+xml; charset=utf-8',
      'cache-control': 'public, max-age=300, s-maxage=3600',
    },
  })
}
