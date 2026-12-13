// The OG card's cache contract, without rendering a PNG: the ETag is the
// profile's rev, and both the 200 and the 304 carry a Cache-Control that the
// CDN can honour. The casing assertion is the one that matters -- workers-og
// merges headers with a plain spread, so a lowercased key would leave its own
// `immutable, max-age=31536000` in place and pin the first card for a year.

import { describe, expect, it } from 'vitest'
import { ogCacheHeaders, ogEtag, ogNotModified } from '../../src/lib/api/og'

const profile = { handle: 'niraj', rev: 7 }

describe('ogEtag', () => {
  it('is the rev-keyed stamp the sheet and metadata routes use', () => {
    expect(ogEtag(profile)).toBe('"og-niraj-7"')
  })

  it('moves with rev and with handle', () => {
    expect(ogEtag({ handle: 'niraj', rev: 8 })).not.toBe(ogEtag(profile))
    expect(ogEtag({ handle: 'ploy', rev: 7 })).not.toBe(ogEtag(profile))
  })
})

describe('ogCacheHeaders', () => {
  const headers = ogCacheHeaders(ogEtag(profile))

  it('uses exactly one casing of Cache-Control, the one workers-og spreads over', () => {
    expect(Object.keys(headers)).toContain('Cache-Control')
    expect(Object.keys(headers).map((key) => key.toLowerCase())).toEqual([
      'etag',
      'cache-control',
      'cloudflare-cdn-cache-control',
    ])
    expect(headers['Cache-Control']).not.toContain('immutable')
  })

  it('gives the edge its own, longer, stale-while-revalidate policy', () => {
    expect(headers['Cache-Control']).toBe('public, max-age=300')
    expect(headers['Cloudflare-CDN-Cache-Control']).toBe(
      'public, max-age=3600, stale-while-revalidate=86400',
    )
  })
})

describe('ogNotModified', () => {
  const etag = ogEtag(profile)

  it('answers a matching If-None-Match with a body-less 304 that keeps the headers', () => {
    const request = new Request('https://giftro.fun/api/og/niraj.png', {
      headers: { 'if-none-match': etag },
    })
    const response = ogNotModified(request, etag)

    expect(response?.status).toBe(304)
    expect(response?.body).toBeNull()
    expect(response?.headers.get('etag')).toBe(etag)
    expect(response?.headers.get('cache-control')).toBe('public, max-age=300')
    expect(response?.headers.get('cloudflare-cdn-cache-control')).toContain(
      'stale-while-revalidate',
    )
  })

  it('renders when the tag does not match', () => {
    const request = new Request('https://giftro.fun/api/og/niraj.png', {
      headers: { 'if-none-match': '"og-niraj-6"' },
    })
    expect(ogNotModified(request, etag)).toBeNull()
  })

  it('renders when there is no tag at all', () => {
    expect(ogNotModified(new Request('https://giftro.fun/api/og/niraj.png'), etag)).toBeNull()
  })
})
