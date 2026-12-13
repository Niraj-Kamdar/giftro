import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  fillWithRecent,
  similarReason,
  similarScore,
  TRENDING_WINDOW_DAYS,
  windowStart,
  type DiscoveryHit,
  type SimilarProfile,
} from '../../src/lib/db/discovery'
import { skillSlug } from '../../src/lib/validation/profile'

const hit = (handle: string): DiscoveryHit => ({
  handle,
  displayName: handle.toUpperCase(),
  title: null,
  kind: 'USER',
  seed: null,
})

const ranked = (handle: string, reason: SimilarProfile['reason']): SimilarProfile => ({
  ...hit(handle),
  score: 1,
  reason,
})

describe('windowStart', () => {
  it('is exactly the window before now', () => {
    const now = new Date('2026-06-15T12:00:00.000Z')
    expect(windowStart(now)).toBe('2026-06-08T12:00:00.000Z')
    expect(windowStart(now, 1)).toBe('2026-06-14T12:00:00.000Z')
    expect(TRENDING_WINDOW_DAYS).toBe(7)
  })
})

describe('similarScore / similarReason', () => {
  it('weights skills over badges over kind', () => {
    expect(similarScore({ sharedSkills: 1, sharedBadges: 1, sameKind: true })).toBe(6)
    expect(similarScore({ sharedSkills: 0, sharedBadges: 1, sameKind: true })).toBe(3)
    expect(similarScore({ sharedSkills: 0, sharedBadges: 0, sameKind: true })).toBe(1)
  })

  it('names the strongest reason', () => {
    expect(similarReason({ sharedSkills: 1, sharedBadges: 2, sameKind: true })).toBe('skills')
    expect(similarReason({ sharedSkills: 0, sharedBadges: 2, sameKind: true })).toBe('badges')
    expect(similarReason({ sharedSkills: 0, sharedBadges: 0, sameKind: true })).toBe('kind')
    expect(similarReason({ sharedSkills: 0, sharedBadges: 0, sameKind: false })).toBe('recent')
  })
})

describe('fillWithRecent', () => {
  it('appends without duplicating and stops at the limit', () => {
    const result = fillWithRecent(
      [ranked('a', 'skills'), ranked('b', 'kind')],
      [hit('b'), hit('c'), hit('d')],
      3,
    )

    expect(result.map((entry) => entry.handle)).toEqual(['a', 'b', 'c'])
    expect(result[2]).toMatchObject({ reason: 'recent', score: 0 })
  })

  it('leaves a full list alone', () => {
    const full = [ranked('a', 'skills'), ranked('b', 'skills')]
    expect(fillWithRecent(full, [hit('c')], 2)).toEqual(full)
  })
})

describe('buildDiscoverySitemapUrls', () => {
  it('lists the hub, every skill once and every org once', async () => {
    const { buildDiscoverySitemapUrls } = await import('../../src/lib/discovery/sitemap')
    const urls = buildDiscoverySitemapUrls({
      skills: ['rust', 'react', 'rust'],
      orgs: ['superteam-th', 'Superteam-TH'],
    })

    expect(urls).toEqual([
      '  <url><loc>https://giftro.fun/discover</loc></url>',
      '  <url><loc>https://giftro.fun/digest</loc></url>',
      '  <url><loc>https://giftro.fun/skills</loc></url>',
      '  <url><loc>https://giftro.fun/badges</loc></url>',
      '  <url><loc>https://giftro.fun/places</loc></url>',
      '  <url><loc>https://giftro.fun/skills/rust</loc></url>',
      '  <url><loc>https://giftro.fun/skills/react</loc></url>',
      '  <url><loc>https://giftro.fun/orgs/superteam-th</loc></url>',
    ])
  })

  it('escapes XML and trims a trailing slash from the origin', async () => {
    const { buildDiscoverySitemapUrls } = await import('../../src/lib/discovery/sitemap')
    const urls = buildDiscoverySitemapUrls({ skills: ['a&b'], orgs: [] }, 'https://giftro.fun/')

    expect(urls).toContain('  <url><loc>https://giftro.fun/skills/a&amp;b</loc></url>')
    expect(urls.every((url) => !url.includes('fun//'))).toBe(true)
  })
})

describe('landing-page paths', () => {
  it('match the canonical the pages render, for both skills and orgs', async () => {
    const { orgLandingPath, skillLandingPath } = await import('../../src/lib/discovery/urls')

    expect(skillLandingPath('rust')).toBe('/skills/rust')
    expect(skillLandingPath(skillSlug('Node.js'))).toBe('/skills/node-js')
    expect(orgLandingPath('superteam-th')).toBe('/orgs/superteam-th')
  })

  // There is no Astro renderer in the unit project, so the wiring itself is
  // asserted at the seam that matters: the page hands Base the canonical the
  // helper builds, rather than a second spelling that could drift.
  it('is what the landing pages pass to Base as canonical', () => {
    const read = (path: string) => readFileSync(new URL(`../../src/pages/${path}`, import.meta.url), 'utf8')

    expect(read('skills/[skill].astro')).toContain('canonical={skill ? skillLandingPath(slug) : undefined}')
    expect(read('orgs/[handle].astro')).toContain('canonical={profile ? orgLandingPath(profile.handle) : undefined}')
  })
})
