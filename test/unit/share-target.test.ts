/**
 * F-137: routing a shared payload into Giftro.
 *
 * These are the rules the share page's buttons are generated from, so what is
 * pinned here is exactly what a phone will offer.
 */

import { describe, expect, it } from 'vitest'
import { giftroHandleFromUrl, shareDestinations } from '../../src/lib/share-target'

const kinds = (input: Parameters<typeof shareDestinations>[0]) =>
  shareDestinations(input).map((destination) => destination.kind)

describe('giftroHandleFromUrl', () => {
  it('reads a handle from a sheet URL', () => {
    expect(giftroHandleFromUrl('https://giftro.fun/niraj')).toBe('niraj')
    expect(giftroHandleFromUrl('https://giftro.fun/niraj?utm=x')).toBe('niraj')
  })

  it('refuses other hosts, nested paths and reserved words', () => {
    expect(giftroHandleFromUrl('https://example.com/niraj')).toBeNull()
    expect(giftroHandleFromUrl('https://giftro.fun/niraj/edit')).toBeNull()
    expect(giftroHandleFromUrl('https://giftro.fun/app')).toBeNull()
    expect(giftroHandleFromUrl('https://giftro.fun/')).toBeNull()
  })
})

describe('shareDestinations', () => {
  it('opens a shared Giftro sheet, and offers search too', () => {
    const destinations = shareDestinations({ url: 'https://giftro.fun/niraj' })
    expect(destinations[0]).toMatchObject({ kind: 'open', href: '/niraj', label: 'OPEN @niraj' })
    expect(kinds({ url: 'https://giftro.fun/niraj' })).toContain('search')
  })

  it('opens a plain link as-is', () => {
    expect(shareDestinations({ url: 'https://example.com/a' })[0]).toMatchObject({
      kind: 'open',
      href: 'https://example.com/a',
    })
  })

  it('turns a shared paragraph into a search, without the URL in the query', () => {
    const search = shareDestinations({
      text: 'Solana devs worth following https://example.com/list',
      title: 'A list',
    }).find((destination) => destination.kind === 'search')
    expect(search).toBeDefined()
    expect(search?.href).toBe(`/app?q=${encodeURIComponent('Solana devs worth following')}`)
  })

  it('offers to claim a single handle-shaped token', () => {
    const destinations = shareDestinations({ text: 'niraj' })
    expect(destinations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'claim', href: '/new?handle=niraj' }),
      ]),
    )
  })

  it('does not offer to claim a reserved word or a sentence', () => {
    expect(kinds({ text: 'help' })).not.toContain('claim')
    expect(kinds({ text: 'a whole sentence here' })).not.toContain('claim')
  })

  it('never duplicates a destination and copes with nothing at all', () => {
    const destinations = shareDestinations({ url: 'https://example.com' })
    const hrefs = destinations.map((destination) => destination.href)
    expect(new Set(hrefs).size).toBe(hrefs.length)
    expect(shareDestinations({})).toEqual([])
  })

  it('caps an absurd shared paragraph', () => {
    const [search] = shareDestinations({ text: 'x'.repeat(5000) })
    expect(search.href.length).toBeLessThan(300)
  })
})
