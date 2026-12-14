import { describe, expect, it } from 'vitest'
import { buildHelpSitemapUrls, buildSitemapUrls } from '../../src/lib/blog/sitemap'
import { filterPublished } from '../../src/lib/blog/posts'

describe('buildSitemapUrls', () => {
  it('lists the blog index and every published post alongside profiles', () => {
    const urls = buildSitemapUrls(
      [{ handle: 'niraj', updatedAt: '2026-12-01T10:00:00.000Z' }],
      [{ id: '1-live', data: { date: new Date('2026-08-25') } }],
    )

    expect(urls).toEqual([
      '  <url><loc>https://giftro.fun/</loc></url>',
      '  <url><loc>https://giftro.fun/orgs</loc></url>',
      '  <url><loc>https://giftro.fun/leaderboard</loc></url>',
      '  <url><loc>https://giftro.fun/blogs</loc></url>',
      '  <url><loc>https://giftro.fun/events</loc></url>',
      '  <url><loc>https://giftro.fun/help</loc></url>',
      '  <url><loc>https://giftro.fun/methodology</loc></url>',
      '  <url><loc>https://giftro.fun/privacy</loc></url>',
      '  <url><loc>https://giftro.fun/terms</loc></url>',
      '  <url><loc>https://giftro.fun/changelog</loc></url>',
      '  <url><loc>https://giftro.fun/supporters</loc></url>',
      '  <url><loc>https://giftro.fun/waitlist</loc></url>',
      '  <url><loc>https://giftro.fun/partners</loc></url>',
      '  <url><loc>https://giftro.fun/status</loc></url>',
      '  <url><loc>https://giftro.fun/blogs/1-live</loc><lastmod>2026-08-25</lastmod></url>',
      '  <url><loc>https://giftro.fun/niraj</loc><lastmod>2026-12-01</lastmod></url>',
    ])
  })

  it('still lists the blog index when no post is published', () => {
    const urls = buildSitemapUrls([], [])

    expect(urls).toContain('  <url><loc>https://giftro.fun/blogs</loc></url>')
    expect(urls.some((url) => url.includes('/blogs/'))).toBe(false)
  })

  it('escapes XML and trims a trailing slash from the origin', () => {
    const urls = buildSitemapUrls(
      [{ handle: 'a&b', updatedAt: '2026-01-01T00:00:00.000Z' }],
      [],
      'https://giftro.fun/',
    )

    expect(urls).toContain('  <url><loc>https://giftro.fun/a&amp;b</loc><lastmod>2026-01-01</lastmod></url>')
    expect(urls.every((url) => !url.includes('fun//'))).toBe(true)
  })

  /**
   * The route composes `filterPublished` with this builder, so the pair is what
   * a draft actually meets. A post with no state row is a draft too -- that is
   * the same default the admin toggle and `/blogs/[slug]` 404 use.
   */
  it('lists only posts D1 says are published', () => {
    const entries = [
      { id: 'live', data: { date: new Date('2026-08-25') } },
      { id: 'draft', data: { date: new Date('2026-08-26') } },
      { id: 'never-toggled', data: { date: new Date('2026-08-27') } },
    ]
    const states = [
      { slug: 'live', published: true },
      { slug: 'draft', published: false },
    ]

    const urls = buildSitemapUrls([], filterPublished(entries, states)).join('\n')

    expect(urls).toContain('/blogs/live')
    expect(urls).not.toContain('/blogs/draft')
    expect(urls).not.toContain('/blogs/never-toggled')
  })

  it('lists help topics as their own canonical pages, escaped', () => {
    expect(buildHelpSitemapUrls(['minting', 'a&b'], 'https://giftro.fun/')).toEqual([
      '  <url><loc>https://giftro.fun/help/minting</loc></url>',
      '  <url><loc>https://giftro.fun/help/a&amp;b</loc></url>',
    ])
  })
})
