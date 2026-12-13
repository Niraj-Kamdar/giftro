import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getCollection } from 'astro:content'
import { listBlogPostStates } from '../../lib/db/blogPost'
import { buildRssFeed } from '../../lib/blog/feed'
import { filterPublished, sortPostsByDate, type BlogPostLike } from '../../lib/blog/posts'

// Publish state is in D1, so the feed is rendered per request for the same
// reason /blogs and /blogs/[slug] are.
export const prerender = false

export const GET: APIRoute = async ({ site, url }) => {
  const states = await listBlogPostStates(env.DB)
  // `astro:content`'s fallback declarations hand plain modules `any`, so
  // narrow once at the boundary.
  const entries = (await getCollection('blog')) as BlogPostLike[]
  const posts = sortPostsByDate(filterPublished(entries, states))
  const origin = site?.origin ?? url.origin

  return new Response(buildRssFeed(posts, { site: origin, feedPath: '/blogs/rss.xml' }), {
    headers: {
      'content-type': 'application/rss+xml; charset=utf-8',
      'cache-control': 'public, max-age=300, s-maxage=3600',
    },
  })
}
