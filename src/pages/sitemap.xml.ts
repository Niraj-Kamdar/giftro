import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { listHandlesForSitemap } from '../lib/db/profile'

export const prerender = false

const escape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const GET: APIRoute = async () => {
  const entries = await listHandlesForSitemap(env.DB)

  const urls = [
    '  <url><loc>https://giftro.fun/</loc></url>',
    '  <url><loc>https://giftro.fun/orgs</loc></url>',
    ...entries.map(
      (entry) =>
        `  <url><loc>https://giftro.fun/${escape(entry.handle)}</loc>` +
        `<lastmod>${entry.updatedAt.slice(0, 10)}</lastmod></url>`,
    ),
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
