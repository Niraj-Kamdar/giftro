import { describe, expect, it } from 'vitest'
import {
  EMBED_HEIGHT,
  EMBED_WIDTH,
  buildOembed,
  escapeHtml,
  parseOembedResource,
} from '../../src/lib/embed/oembed'

describe('parseOembedResource', () => {
  it('accepts a sheet URL and the widget URL', () => {
    expect(parseOembedResource('https://giftro.fun/niraj')).toBe('niraj')
    expect(parseOembedResource('https://giftro.fun/embed/niraj')).toBe('niraj')
    expect(parseOembedResource('https://giftro.fun/NIRAJ?utm=x')).toBe('niraj')
  })

  it('only answers for the host serving the request', () => {
    expect(parseOembedResource('https://giftro.fun/niraj', 'giftro.fun')).toBe('niraj')
    expect(parseOembedResource('https://evil.example/niraj', 'giftro.fun')).toBeNull()
  })

  it('rejects anything that is not a claimable handle', () => {
    expect(parseOembedResource('https://giftro.fun/api/oembed')).toBeNull()
    expect(parseOembedResource('https://giftro.fun/new')).toBeNull()
    expect(parseOembedResource('https://giftro.fun/ab')).toBeNull()
    expect(parseOembedResource('https://giftro.fun/')).toBeNull()
    expect(parseOembedResource('javascript:alert(1)')).toBeNull()
    expect(parseOembedResource('not a url')).toBeNull()
  })
})

describe('buildOembed', () => {
  const profile = { handle: 'niraj', displayName: 'Niraj' }
  const origin = 'https://giftro.fun'

  it('describes a rich iframe embed', () => {
    const payload = buildOembed(profile, origin)

    expect(payload).toMatchObject({
      version: '1.0',
      type: 'rich',
      provider_name: 'Giftro',
      provider_url: origin,
      title: 'Niraj on Giftro',
      author_name: 'Niraj',
      author_url: 'https://giftro.fun/niraj',
      width: EMBED_WIDTH,
      height: EMBED_HEIGHT,
    })
    expect(payload.html).toContain('src="https://giftro.fun/embed/niraj"')
    expect(payload.html).toContain(`width="${EMBED_WIDTH}"`)
    expect(payload.html).toContain('loading="lazy"')
  })

  it('lets a size hint shrink the widget but never grow it', () => {
    expect(buildOembed(profile, origin, 360, 500)).toMatchObject({ width: 360, height: 500 })
    expect(buildOembed(profile, origin, 2000, 2000)).toMatchObject({
      width: EMBED_WIDTH,
      height: EMBED_HEIGHT,
    })
  })

  it('escapes the display name inside the iframe title', () => {
    const payload = buildOembed({ handle: 'niraj', displayName: 'A "quote" & <tag>' }, origin)
    expect(payload.html).toContain('title="A &quot;quote&quot; &amp; &lt;tag&gt; on Giftro"')
    expect(payload.html).not.toContain('<tag>')
  })
})

describe('escapeHtml', () => {
  it('escapes every character that can leave an attribute or element', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;',
    )
  })
})
