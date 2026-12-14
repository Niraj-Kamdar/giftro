import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getCollection } from 'astro:content'
import { listHandlesForSitemap } from '../lib/db/profile'
import { listBlogPostStates } from '../lib/db/blogPost'
import { filterPublished } from '../lib/blog/posts'
import { buildSitemapUrls, buildHelpSitemapUrls, type SitemapPost } from '../lib/blog/sitemap'
import { buildDiscoverySitemapUrls } from '../lib/discovery/sitemap'
import { listOrgHandles } from '../lib/db/discovery'
import { listStoredSkills } from '../lib/db/skills'
import { SKILL_TAXONOMY, skillSlug } from '../lib/validation/profile'
import { HELP_TOPICS } from '../lib/help/topics'

export const prerender = false

export const GET: APIRoute = async () => {
  const [entries, states, collection, storedSkills, orgs] = await Promise.all([
    listHandlesForSitemap(env.DB),
    listBlogPostStates(env.DB),
    // `astro:content`'s fallback declarations hand plain modules `any`, so
    // narrow once at the boundary.
    getCollection('blog') as Promise<SitemapPost[]>,
    listStoredSkills(env.DB),
    listOrgHandles(env.DB),
  ])
  // Drafts are excluded here, not just hidden from the pages: a sitemap that
  // lists an unpublished post advertises a 404.
  const posts = filterPublished(collection, states)

  // Curated skills keep a landing page before anybody lists them, so both
  // halves are listed; the slug dedupes the overlap.
  const skillSlugs = [...new Set([...SKILL_TAXONOMY, ...storedSkills].map(skillSlug))]

  const urls = [
    ...buildSitemapUrls(entries, posts),
    ...buildDiscoverySitemapUrls({ skills: skillSlugs, orgs }),
    ...buildHelpSitemapUrls(HELP_TOPICS.map((topic) => topic.slug)),
  ].join('\n')

  const body = `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`

  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=300, s-maxage=3600',
    },
  })
}
