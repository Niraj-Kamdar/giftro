import { describe, expect, it } from 'vitest'
import {
  absoluteUrl,
  discordSnippet,
  embedSnippet,
  embedUrl,
  ogImagePath,
  ogImageUrl,
  telegramIntentUrl,
  xIntentUrl,
} from '../../src/lib/share'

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

describe('telegramIntentUrl', () => {
  it('encodes the canonical URL and the text', () => {
    const intent = new URL(telegramIntentUrl('giftro.fun/niraj', 'Niraj on Giftro'))

    expect(intent.origin + intent.pathname).toBe('https://t.me/share/url')
    expect(intent.searchParams.get('url')).toBe('https://giftro.fun/niraj')
    expect(intent.searchParams.get('text')).toBe('Niraj on Giftro')
  })

  it('leaves out empty text, and keeps a query string in the shared URL', () => {
    const bare = new URL(telegramIntentUrl('giftro.fun/niraj?ref=x', '   '))
    expect(bare.searchParams.has('text')).toBe(false)
    expect(bare.searchParams.get('url')).toBe('https://giftro.fun/niraj?ref=x')
  })
})

describe('OG image path', () => {
  it('names the existing dynamic OG route', () => {
    expect(ogImagePath('niraj')).toBe('/api/og/niraj.png')
    expect(ogImageUrl('niraj')).toBe('https://giftro.fun/api/og/niraj.png')
  })

  it('keeps the origin it was given, so preview and local unfurl correctly', () => {
    expect(ogImageUrl('niraj', 'http://localhost:4321')).toBe(
      'http://localhost:4321/api/og/niraj.png',
    )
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

describe('embedUrl', () => {
  it('moves the handle under /embed', () => {
    expect(embedUrl('giftro.fun/niraj')).toBe('https://giftro.fun/embed/niraj')
    expect(embedUrl('https://giftro.fun/niraj')).toBe('https://giftro.fun/embed/niraj')
  })

  it('does not nest an already-embed URL', () => {
    expect(embedUrl('https://giftro.fun/embed/niraj')).toBe('https://giftro.fun/embed/niraj')
  })

  it('keeps the origin it was given', () => {
    expect(embedUrl('http://localhost:4321/niraj')).toBe('http://localhost:4321/embed/niraj')
  })
})

describe('embedSnippet', () => {
  it('is a lazy iframe pointing at the widget', () => {
    expect(embedSnippet('giftro.fun/niraj', 'Niraj on Giftro')).toBe(
      '<iframe src="https://giftro.fun/embed/niraj" width="480" height="640" ' +
        'title="Niraj on Giftro" loading="lazy" style="border:0;max-width:100%"></iframe>',
    )
  })

  it('escapes the title into the attribute instead of breaking out of it', () => {
    const snippet = embedSnippet('giftro.fun/niraj', 'A "quote" & <tag>')
    expect(snippet).toContain('title="A &quot;quote&quot; &amp; &lt;tag&gt;"')
    expect(snippet).not.toContain('title="A "quote"')
  })
})
