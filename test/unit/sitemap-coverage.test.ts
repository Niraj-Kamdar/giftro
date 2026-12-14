/**
 * Sitemap completeness.
 *
 * `sitemap.xml` is assembled from two pure builders, so nothing forces it to
 * keep up with new pages: a route can ship and simply never be advertised.
 * This pins the public, indexable route list and checks each one is present,
 * including the dynamic halves (a profile sheet, a blog post, an org landing
 * page and a skill landing page).
 *
 * Private surfaces (`/new`, `/app`, `/admin`, `/settings`, `/<handle>/edit`,
 * `/api`) are deliberately absent, as are redirects like `/random`.
 */

import { describe, expect, it } from 'vitest'
import { buildHelpSitemapUrls, buildSitemapUrls } from '../../src/lib/blog/sitemap'
import { buildDiscoverySitemapUrls } from '../../src/lib/discovery/sitemap'

const ORIGIN = 'https://giftro.fun'

const PUBLIC_ROUTES = [
  '/',
  '/blogs',
  '/orgs',
  '/badges',
  '/places',
  '/leaderboard',
  '/events',
  '/help',
  '/discover',
  '/digest',
  '/skills',
  '/methodology',
  '/privacy',
  '/terms',
  '/changelog',
  '/supporters',
  '/waitlist',
  '/partners',
  '/status',
] as const

const xml = () =>
  [
    ...buildSitemapUrls(
      [{ handle: 'niraj', updatedAt: '2026-12-01T10:00:00.000Z' }],
      [{ id: '1-live', data: { date: new Date('2026-08-25') } }],
    ),
    ...buildDiscoverySitemapUrls({ skills: ['rust'], orgs: ['superteam-th'] }),
    ...buildHelpSitemapUrls(['minting']),
  ].join('\n')

describe('sitemap covers the public route list', () => {
  it.each(PUBLIC_ROUTES)('lists %s', (route) => {
    expect(xml()).toContain(`<loc>${ORIGIN}${route}</loc>`)
  })

  it('lists the dynamic public pages', () => {
    for (const path of ['/niraj', '/blogs/1-live', '/orgs/superteam-th', '/skills/rust', '/help/minting']) {
      expect(xml()).toContain(`<loc>${ORIGIN}${path}</loc>`)
    }
  })

  it('leaves the private surfaces out', () => {
    for (const path of ['/new', '/app', '/admin', '/settings', '/api', '/niraj/edit']) {
      expect(xml()).not.toContain(`<loc>${ORIGIN}${path}</loc>`)
    }
  })
})
