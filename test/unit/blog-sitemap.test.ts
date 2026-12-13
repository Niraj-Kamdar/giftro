import { describe, expect, it } from 'vitest'
import { buildSitemapUrls } from '../../src/lib/blog/sitemap'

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
})
