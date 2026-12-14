/**
 * Sitemap URL entries. Pure so the shape can be tested without a Worker: the
 * route supplies profiles from D1 and already-published blog posts.
 */

export type SitemapProfile = { handle: string; updatedAt: string }
export type SitemapPost = { id: string; data: { date: Date } }

const escape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function buildSitemapUrls(
  profiles: readonly SitemapProfile[],
  posts: readonly SitemapPost[],
  origin = 'https://giftro.fun',
): string[] {
  const base = origin.replace(/\/+$/, '')

  return [
    `  <url><loc>${base}/</loc></url>`,
    `  <url><loc>${base}/orgs</loc></url>`,
    `  <url><loc>${base}/leaderboard</loc></url>`,
    `  <url><loc>${base}/blogs</loc></url>`,
    // The static half of the public site. Kept here rather than in the route so
    // `test/unit/sitemap-coverage.test.ts` can hold it to the route list.
    `  <url><loc>${base}/events</loc></url>`,
    `  <url><loc>${base}/help</loc></url>`,
    `  <url><loc>${base}/methodology</loc></url>`,
    `  <url><loc>${base}/privacy</loc></url>`,
    `  <url><loc>${base}/terms</loc></url>`,
    `  <url><loc>${base}/changelog</loc></url>`,
    `  <url><loc>${base}/supporters</loc></url>`,
    `  <url><loc>${base}/waitlist</loc></url>`,
    `  <url><loc>${base}/partners</loc></url>`,
    `  <url><loc>${base}/status</loc></url>`,
    ...posts.map(
      (post) =>
        `  <url><loc>${base}/blogs/${escape(post.id)}</loc>` +
        `<lastmod>${post.data.date.toISOString().slice(0, 10)}</lastmod></url>`,
    ),
    ...profiles.map(
      (entry) =>
        `  <url><loc>${base}/${escape(entry.handle)}</loc>` +
        `<lastmod>${entry.updatedAt.slice(0, 10)}</lastmod></url>`,
    ),
  ]
}

/**
 * Help topics are a fixed corpus (`lib/help/topics`) with one canonical page
 * each, so they belong in the sitemap even though no database lists them.
 */
export function buildHelpSitemapUrls(
  slugs: readonly string[],
  origin = 'https://giftro.fun',
): string[] {
  const base = origin.replace(/\/+$/, '')
  return slugs.map((slug) => `  <url><loc>${base}/help/${escape(slug)}</loc></url>`)
}
