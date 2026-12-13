/**
 * Event request rules: the caps, the timestamp normalisation, and the one
 * cross-field rule (start before end) that a per-field parser cannot see.
 */

import { describe, expect, it } from 'vitest'
import {
  MAX_EVENT_DESCRIPTION,
  MAX_EVENT_TITLE,
  isValidEventSlug,
  isValidEventWindow,
  parseCheckinCode,
  parseEventCreate,
  parseEventPatch,
  parseEventRsvp,
  slugifyEventTitle,
} from '../../src/lib/validation/event'

const BASE = { title: 'Devcon Meetup', startsAt: '2026-12-20T18:00:00Z' }

describe('parseEventCreate', () => {
  it('normalises the timestamps and derives a slug from the title', () => {
    const parsed = parseEventCreate({
      ...BASE,
      endsAt: '2026-12-21T04:00:00+07:00',
      description: '  Talks   and pizza ',
    })

    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value).toEqual({
      slug: 'devcon-meetup',
      title: 'Devcon Meetup',
      description: 'Talks and pizza',
      startsAt: '2026-12-20T18:00:00.000Z',
      endsAt: '2026-12-20T21:00:00.000Z',
      location: null,
      url: null,
      capacity: null,
    })
  })

  it('keeps a supplied slug and accepts the optional columns', () => {
    const parsed = parseEventCreate({
      ...BASE,
      slug: 'devcon-2026',
      location: 'Bangkok',
      url: 'https://lu.ma/devcon',
      capacity: 80,
    })

    expect(parsed.ok && parsed.value.slug).toBe('devcon-2026')
    expect(parsed.ok && parsed.value.capacity).toBe(80)
    expect(parsed.ok && parsed.value.location).toBe('Bangkok')
  })

  it('rejects an end that is not after the start', () => {
    const same = parseEventCreate({ ...BASE, endsAt: BASE.startsAt })
    expect(same.ok).toBe(false)
    if (!same.ok)
      expect(same.errors).toContainEqual({ field: 'endsAt', reason: 'MUST_BE_AFTER_START' })

    const before = parseEventCreate({ ...BASE, endsAt: '2026-12-20T17:00:00Z' })
    expect(before.ok).toBe(false)
  })

  it('requires a title and a start', () => {
    const parsed = parseEventCreate({})
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) {
      expect(parsed.errors).toEqual(
        expect.arrayContaining([
          { field: 'title', reason: 'REQUIRED' },
          { field: 'startsAt', reason: 'REQUIRED' },
        ]),
      )
    }
  })

  it('rejects an unparseable timestamp', () => {
    const parsed = parseEventCreate({ ...BASE, startsAt: 'next tuesday' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.errors).toContainEqual({ field: 'startsAt', reason: 'INVALID' })
  })

  it(`caps the title at ${MAX_EVENT_TITLE} and the description at ${MAX_EVENT_DESCRIPTION}`, () => {
    expect(parseEventCreate({ ...BASE, title: 'x'.repeat(MAX_EVENT_TITLE + 1) }).ok).toBe(false)
    expect(
      parseEventCreate({ ...BASE, description: 'x'.repeat(MAX_EVENT_DESCRIPTION + 1) }).ok,
    ).toBe(false)
    expect(parseEventCreate({ ...BASE, description: 'x'.repeat(MAX_EVENT_DESCRIPTION) }).ok).toBe(
      true,
    )
  })

  it('rejects a non-web url scheme', () => {
    const parsed = parseEventCreate({ ...BASE, url: 'javascript:alert(1)' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok)
      expect(parsed.errors).toContainEqual({ field: 'url', reason: 'UNSUPPORTED_SCHEME' })
  })

  it('rejects a malformed slug', () => {
    expect(parseEventCreate({ ...BASE, slug: 'Not A Slug' }).ok).toBe(false)
  })

  it('rejects a non-positive capacity', () => {
    expect(parseEventCreate({ ...BASE, capacity: 0 }).ok).toBe(false)
    expect(parseEventCreate({ ...BASE, capacity: 1 }).ok).toBe(true)
  })
})

describe('parseEventPatch', () => {
  it('returns only the fields supplied', () => {
    const parsed = parseEventPatch({ title: 'Renamed' })
    expect(parsed).toEqual({ ok: true, value: { title: 'Renamed' } })
  })

  it('allows clearing nullable columns explicitly', () => {
    const parsed = parseEventPatch({ endsAt: null, location: null, capacity: null })
    expect(parsed.ok && parsed.value).toEqual({ endsAt: null, location: null, capacity: null })
  })

  it('is fine with an empty patch', () => {
    expect(parseEventPatch({})).toEqual({ ok: true, value: {} })
  })

  it('rejects a bad timestamp rather than dropping it', () => {
    expect(parseEventPatch({ startsAt: 'soon' }).ok).toBe(false)
  })
})

describe('parseEventRsvp', () => {
  it('accepts the three answers only', () => {
    expect(parseEventRsvp({ status: 'GOING' })).toEqual({ ok: true, value: 'GOING' })
    expect(parseEventRsvp({ status: 'NOPE' }).ok).toBe(false)
    expect(parseEventRsvp({}).ok).toBe(false)
  })
})

describe('parseCheckinCode', () => {
  it('normalises to upper case', () => {
    expect(parseCheckinCode({ code: 'abcd2345efgh' })).toEqual({ ok: true, value: 'ABCD2345EFGH' })
  })

  it('rejects a code outside the alphabet or too short', () => {
    expect(parseCheckinCode({ code: 'short' }).ok).toBe(false)
    expect(parseCheckinCode({ code: 'ABCD!234EFGH' }).ok).toBe(false)
  })

  it('reports a missing code', () => {
    const parsed = parseCheckinCode({})
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.errors).toEqual([{ field: 'code', reason: 'REQUIRED' }])
  })
})

describe('slugifyEventTitle', () => {
  it('folds accents and collapses punctuation', () => {
    expect(slugifyEventTitle('Café Night: Talks & Pizza!')).toBe('cafe-night-talks-pizza')
  })

  it('never returns an empty slug', () => {
    expect(slugifyEventTitle('!!!')).toBe('event')
  })

  it('truncates to the column cap without a trailing hyphen', () => {
    const slug = slugifyEventTitle('a'.repeat(60))
    expect(slug.length).toBeLessThanOrEqual(48)
    expect(slug.endsWith('-')).toBe(false)
    expect(isValidEventSlug(slug)).toBe(true)
  })
})

describe('isValidEventWindow', () => {
  it('accepts an open end and a later one', () => {
    expect(isValidEventWindow('2026-12-20T18:00:00Z', null)).toBe(true)
    expect(isValidEventWindow('2026-12-20T18:00:00Z', '2026-12-20T20:00:00Z')).toBe(true)
  })

  it('rejects an end at or before the start', () => {
    expect(isValidEventWindow('2026-12-20T18:00:00Z', '2026-12-20T18:00:00Z')).toBe(false)
    expect(isValidEventWindow('2026-12-20T18:00:00Z', '2026-12-20T17:00:00Z')).toBe(false)
  })
})
