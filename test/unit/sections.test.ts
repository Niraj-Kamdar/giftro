// F-007: the sections column is opaque JSON, so the resolver has to survive
// anything a hand edit or an older row can put there -- and re-check the URLs
// the validator only checked on the way in.

import { describe, expect, it } from 'vitest'
import { resolveSections } from '../../src/lib/sheet/sections'
import { MAX_SECTIONS } from '../../src/lib/validation/profile'

describe('resolveSections', () => {
  it('reads nothing from nonsense', () => {
    for (const stored of [null, undefined, {}, 'NOW', 42]) {
      expect(resolveSections(stored)).toEqual([])
    }
  })

  it('keeps a well-formed section', () => {
    expect(
      resolveSections([
        {
          title: ' NOW ',
          body: ' Building. ',
          links: [{ label: 'SITE', url: 'https://example.com' }],
          mediaUrl: '/media/profiles/niraj/quest-0123456789abcdef0123456789abcdef.png',
        },
      ]),
    ).toEqual([
      {
        title: 'NOW',
        body: 'Building.',
        links: [{ label: 'SITE', url: 'https://example.com' }],
        mediaUrl: '/media/profiles/niraj/quest-0123456789abcdef0123456789abcdef.png',
      },
    ])
  })

  it('skips a section with no heading rather than rendering an empty box', () => {
    const sections = resolveSections([{ title: '  ' }, { title: 'OK' }])
    expect(sections.map((section) => section.title)).toEqual(['OK'])
  })

  it('drops links and images that are not safe URLs', () => {
    const [section] = resolveSections([
      {
        title: 'X',
        links: [
          { label: 'BAD', url: 'javascript:alert(1)' },
          { label: 'OK', url: 'https://example.com' },
          { label: '', url: 'https://example.com' },
        ],
        mediaUrl: 'data:image/png;base64,xx',
      },
    ])
    expect(section.links).toEqual([{ label: 'OK', url: 'https://example.com' }])
    expect(section.mediaUrl).toBeNull()
  })

  it('caps the list and each field', () => {
    const many = Array.from({ length: MAX_SECTIONS + 3 }, (_, index) => ({
      title: `S${index}`,
      body: 'x'.repeat(5_000),
    }))
    const sections = resolveSections(many)
    expect(sections).toHaveLength(MAX_SECTIONS)
    expect(sections[0].body).toHaveLength(2_000)
  })
})
