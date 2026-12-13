import { describe, expect, it } from 'vitest'
import { absoluteUrl, discordSnippet, xIntentUrl } from '../../src/lib/share'

describe('absoluteUrl', () => {
  it('leaves an absolute URL alone', () => {
    expect(absoluteUrl('https://giftro.fun/niraj')).toBe('https://giftro.fun/niraj')
    expect(absoluteUrl('http://localhost:4321/niraj')).toBe('http://localhost:4321/niraj')
  })

  it('gives the stored display form a scheme', () => {
    expect(absoluteUrl('giftro.fun/niraj')).toBe('https://giftro.fun/niraj')
  })
})

describe('xIntentUrl', () => {
  it('encodes the URL as a parameter', () => {
    expect(xIntentUrl('giftro.fun/niraj')).toBe(
      'https://x.com/intent/post?url=https%3A%2F%2Fgiftro.fun%2Fniraj',
    )
  })

  it('adds the text only when there is some', () => {
    const withText = new URL(xIntentUrl('giftro.fun/niraj', 'Niraj on Giftro'))
    expect(withText.searchParams.get('text')).toBe('Niraj on Giftro')

    const without = new URL(xIntentUrl('giftro.fun/niraj', '   '))
    expect(without.searchParams.has('text')).toBe(false)
  })
})

describe('discordSnippet', () => {
  it('bolds the title above the link', () => {
    expect(discordSnippet('Niraj on Giftro', 'giftro.fun/niraj')).toBe(
      '**Niraj on Giftro**\nhttps://giftro.fun/niraj',
    )
  })

  it('falls back to the bare link with no title', () => {
    expect(discordSnippet('  ', 'giftro.fun/niraj')).toBe('https://giftro.fun/niraj')
  })
})
