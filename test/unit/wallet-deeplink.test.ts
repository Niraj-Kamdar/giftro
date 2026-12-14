import { describe, expect, it } from 'vitest'
import {
  isMobileUserAgent,
  walletBrowseLink,
  walletHandoff,
} from '../../src/lib/wallet/deepLink'

const PAGE = 'https://giftro.fun/app?tab=mine#top'
const REF = 'https://giftro.fun'

describe('walletBrowseLink', () => {
  it('encodes the page and the referrer so neither can break the outer link', () => {
    const href = walletBrowseLink('Phantom', PAGE, REF)
    expect(href).not.toBeNull()
    expect(href).toContain(encodeURIComponent(PAGE))
    expect(href).toContain(`ref=${encodeURIComponent(REF)}`)
    // The page's own query and fragment must not leak into the outer query.
    expect(href?.split('?')[1]).toBe(`ref=${encodeURIComponent(REF)}`)
  })

  it('is https for every known wallet', () => {
    for (const name of ['Phantom', 'Solflare', 'Backpack']) {
      expect(walletBrowseLink(name, PAGE, REF)).toMatch(/^https:\/\//)
    }
  })

  it('knows nothing about an unknown wallet', () => {
    expect(walletBrowseLink('NotAWallet', PAGE, REF)).toBeNull()
  })
})

describe('walletHandoff', () => {
  it('prefers the deep link and says so', () => {
    expect(walletHandoff({ name: 'Phantom', url: 'https://phantom.app' }, PAGE, REF)).toMatchObject({
      browse: true,
    })
  })

  it('falls back to the install page for a wallet with no browse link', () => {
    expect(
      walletHandoff({ name: 'Other', url: 'https://other.example' }, PAGE, REF),
    ).toEqual({ name: 'Other', href: 'https://other.example', browse: false })
  })
})

describe('isMobileUserAgent', () => {
  it('recognises phones and tablets', () => {
    expect(isMobileUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(true)
    expect(isMobileUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe(true)
    expect(isMobileUserAgent('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe(true)
  })

  it('does not treat a desktop as mobile', () => {
    expect(isMobileUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe(false)
    expect(isMobileUserAgent('Mozilla/5.0 (X11; Linux x86_64)')).toBe(false)
  })
})
