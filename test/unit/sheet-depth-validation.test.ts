// The rules added with migration 0022: the optional identity fields (F-014,
// F-015), free-form sections (F-007), and the quest depth fields (F-008, F-009,
// F-011, F-018). One case per rule that can reject a write.

import { describe, expect, it } from 'vitest'
import {
  MAX_SECTIONS,
  parseProfilePatch,
  isValidTimezone,
} from '../../src/lib/validation/profile'
import { parseQuestPatch } from '../../src/lib/validation/quest'

const reasons = (result: { ok: boolean; errors?: { field: string; reason: string }[] }) =>
  Object.fromEntries((result.errors ?? []).map((error) => [error.field, error.reason]))

const patch = (body: unknown) => parseProfilePatch(body)
const quest = (body: unknown) => parseQuestPatch(body)

const section = (overrides: Record<string, unknown> = {}) => ({
  title: 'NOW',
  body: 'Building things.',
  links: [{ label: 'SITE', url: 'https://example.com' }],
  mediaUrl: '/media/profiles/niraj/quest-0123456789abcdef0123456789abcdef.png',
  ...overrides,
})

describe('identity extras', () => {
  it('accepts and trims short optional lines', () => {
    const result = patch({
      pronouns: '  they/them ',
      location: ' Bengaluru, IN ',
      timezone: 'Asia/Kolkata',
      availability: 'OPEN_TO_COLLAB',
    })
    expect(result.ok && result.value).toMatchObject({
      pronouns: 'they/them',
      location: 'Bengaluru, IN',
      timezone: 'Asia/Kolkata',
      availability: 'OPEN_TO_COLLAB',
    })
  })

  it('clears a field with null and leaves an absent one alone', () => {
    const result = patch({ pronouns: null, availability: null })
    expect(result.ok && result.value).toEqual({ pronouns: null, availability: null })
  })

  it('caps each free-form line', () => {
    expect(reasons(patch({ pronouns: 'x'.repeat(33) }))).toEqual({ pronouns: 'TOO_LONG' })
    expect(reasons(patch({ location: 'x'.repeat(65) }))).toEqual({ location: 'TOO_LONG' })
    expect(reasons(patch({ timezone: 'x'.repeat(65) }))).toEqual({ timezone: 'TOO_LONG' })
  })

  it('rejects an availability outside the closed set', () => {
    expect(reasons(patch({ availability: 'VIBING' }))).toEqual({ availability: 'NOT_ALLOWED' })
    expect(reasons(patch({ availability: 7 }))).toEqual({ availability: 'EXPECTED_STRING' })
  })

  it('accepts real IANA zones and rejects invented ones', () => {
    expect(isValidTimezone('Asia/Kolkata')).toBe(true)
    expect(isValidTimezone('UTC')).toBe(true)
    expect(isValidTimezone('Mars/Olympus')).toBe(false)
    expect(reasons(patch({ timezone: 'Mars/Olympus' }))).toEqual({
      timezone: 'INVALID_TIMEZONE',
    })
  })
})

describe('free-form sections', () => {
  it('accepts a well-formed list and keeps it whole', () => {
    const result = patch({ sections: [section()] })
    expect(result.ok && result.value.sections).toEqual([
      {
        title: 'NOW',
        body: 'Building things.',
        links: [{ label: 'SITE', url: 'https://example.com' }],
        mediaUrl: '/media/profiles/niraj/quest-0123456789abcdef0123456789abcdef.png',
      },
    ])
  })

  it('clears the column with null', () => {
    expect(patch({ sections: null })).toEqual({ ok: true, value: { sections: null } })
  })

  it('rejects a non-array and an over-long list', () => {
    expect(reasons(patch({ sections: 'NOW' }))).toEqual({ sections: 'EXPECTED_ARRAY' })
    expect(
      reasons(patch({ sections: Array.from({ length: MAX_SECTIONS + 1 }, () => section()) })),
    ).toEqual({ sections: 'TOO_MANY_ITEMS' })
  })

  it('drops a section with no title but keeps the rest', () => {
    const result = patch({ sections: [section({ title: '' }), section({ title: 'LATER' })] })
    expect(result.ok).toBe(false)
    expect(reasons(result)).toEqual({ 'sections[0].title': 'REQUIRED' })
  })

  it('refuses a link with a non-web scheme', () => {
    const result = patch({
      sections: [section({ links: [{ label: 'X', url: 'javascript:alert(1)' }] })],
    })
    expect(reasons(result)).toEqual({
      'sections[0].links[0].url': 'UNSUPPORTED_SCHEME',
    })
  })

  it('refuses a media URL that is neither http(s) nor /media', () => {
    const result = patch({ sections: [section({ mediaUrl: 'data:image/png;base64,xx' })] })
    expect(reasons(result)).toEqual({ 'sections[0].mediaUrl': 'UNSUPPORTED_SCHEME' })
  })

  it('caps links per section', () => {
    const links = Array.from({ length: 7 }, (_, index) => ({
      label: `L${index}`,
      url: `https://example.com/${index}`,
    }))
    expect(reasons(patch({ sections: [section({ links })] }))).toEqual({
      'sections[0].links': 'TOO_MANY_ITEMS',
    })
  })
})

describe('quest depth fields', () => {
  it('accepts publication, media and details in one patch', () => {
    const result = quest({
      visibility: 'UNLISTED',
      draft: true,
      publishAt: '2026-12-20T10:30:00Z',
      media: {
        imageUrl: '/media/profiles/niraj/quest-0123456789abcdef0123456789abcdef.png',
        linkUrl: 'https://demo.example',
        repo: 'https://github.com/Niraj-Kamdar/giftro',
      },
      details: 'The longer story.',
    })

    expect(result.ok && result.value).toEqual({
      visibility: 'UNLISTED',
      draft: true,
      publishAt: '2026-12-20T10:30:00.000Z',
      media: {
        imageUrl: '/media/profiles/niraj/quest-0123456789abcdef0123456789abcdef.png',
        linkUrl: 'https://demo.example',
        repo: 'https://github.com/Niraj-Kamdar/giftro',
      },
      details: 'The longer story.',
    })
  })

  it('rejects an unknown visibility and a non-boolean draft', () => {
    expect(reasons(quest({ visibility: 'SECRET' }))).toEqual({ visibility: 'NOT_ALLOWED' })
    expect(reasons(quest({ draft: 'yes' }))).toEqual({ draft: 'EXPECTED_BOOLEAN' })
  })

  it('normalises a publish time and rejects one it cannot parse', () => {
    expect(quest({ publishAt: null })).toEqual({ ok: true, value: { publishAt: null } })
    expect(reasons(quest({ publishAt: 'next tuesday' }))).toEqual({
      publishAt: 'EXPECTED_TIMESTAMP',
    })
    expect(reasons(quest({ publishAt: 123 }))).toEqual({ publishAt: 'EXPECTED_STRING' })
  })

  it('stores an empty media object as null', () => {
    expect(quest({ media: { imageUrl: null, linkUrl: '', repo: null } })).toEqual({
      ok: true,
      value: { media: null },
    })
  })

  it('refuses a media URL outside the allowlist, per field', () => {
    const result = quest({ media: { repo: 'javascript:alert(1)' } })
    expect(reasons(result)).toEqual({ 'media.repo': 'UNSUPPORTED_SCHEME' })

    const image = quest({ media: { imageUrl: 'data:image/png;base64,xx' } })
    expect(reasons(image)).toEqual({ 'media.imageUrl': 'UNSUPPORTED_SCHEME' })
  })

  it('rejects a media object that is not an object or is oversized', () => {
    expect(reasons(quest({ media: 'https://x' }))).toEqual({ media: 'EXPECTED_OBJECT' })
    expect(
      reasons(quest({ media: { linkUrl: `https://example.com/${'a'.repeat(3000)}` } })),
    ).toEqual({ media: 'TOO_LARGE' })
  })

  it('caps the details body', () => {
    expect(reasons(quest({ details: 'x'.repeat(4_001) }))).toEqual({ details: 'TOO_LONG' })
  })
})
