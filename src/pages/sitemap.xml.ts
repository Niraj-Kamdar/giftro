import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getCollection } from 'astro:content'
import { listHandlesForSitemap } from '../lib/db/profile'
import { listBlogPostStates } from '../lib/db/blogPost'
import { filterPublished } from '../lib/blog/posts'
import { buildSitemapUrls, type SitemapPost } from '../lib/blog/sitemap'

export const prerender = false

export const GET: APIRoute = async () => {
  const [entries, states, collection] = await Promise.all([
    listHandlesForSitemap(env.DB),
    listBlogPostStates(env.DB),
    // `astro:content`'s fallback declarations hand plain modules `any`, so
    // narrow once at the boundary.
    getCollection('blog') as Promise<SitemapPost[]>,
  ])
  // Drafts are excluded here, not just hidden from the pages: a sitemap that
  // lists an unpublished post advertises a 404.
  const posts = filterPublished(collection, states)

  const urls = buildSitemapUrls(entries, posts).join('\n')

  const body = `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`

  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=300, s-maxage=3600',
    },
  })
}
