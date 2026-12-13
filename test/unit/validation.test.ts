import { describe, expect, it } from 'vitest'
import {
  MAX_PINNED_COMMS,
  parseProfileCreate,
  parseProfilePatch,
} from '../../src/lib/validation/profile'
import { parseQuestCreate, parseQuestPatch } from '../../src/lib/validation/quest'

const validProfile = {
  handle: 'niraj',
  kind: 'USER',
  displayName: 'NIRAJ KAMDAR',
  joinedOn: '2021-03-01',
}

/** Reasons keyed by field, so assertions read as "what was wrong with what". */
const reasons = (result: { ok: boolean; errors?: { field: string; reason: string }[] }) =>
  Object.fromEntries((result.errors ?? []).map((e) => [e.field, e.reason]))

describe('parseProfileCreate', () => {
  it('accepts a minimal profile and normalises the handle', () => {
    const result = parseProfileCreate({ ...validProfile, handle: '  NIRAJ ' })
    expect(result.ok && result.value.handle).toBe('niraj')
  })

  it('names every missing required field at once', () => {
    const result = parseProfileCreate({})
    expect(reasons(result)).toEqual({
      handle: 'REQUIRED',
      kind: 'REQUIRED',
      displayName: 'REQUIRED',
      joinedOn: 'REQUIRED',
    })
  })

  // A supplied-but-rejected field should carry its specific reason, never a
  // misleading REQUIRED on top of it.
  it('reports why a supplied field was rejected instead of calling it missing', () => {
    expect(reasons(parseProfileCreate({ ...validProfile, handle: 'admin' }))).toEqual({
      handle: 'RESERVED',
    })
    expect(reasons(parseProfileCreate({ ...validProfile, kind: 'BOT' }))).toEqual({
      kind: 'NOT_ALLOWED',
    })
    expect(reasons(parseProfileCreate({ ...validProfile, displayName: '   ' }))).toEqual({
      displayName: 'EMPTY',
    })
  })

  it('requires a calendar date, not a timestamp', () => {
    expect(reasons(parseProfileCreate({ ...validProfile, joinedOn: '2021-03-01T00:00:00Z' })))
      .toEqual({ joinedOn: 'TOO_LONG' })
    expect(reasons(parseProfileCreate({ ...validProfile, joinedOn: 'MAR 2021' }))).toEqual({
      joinedOn: 'EXPECTED_ISO_DATE',
    })
  })

  it('accepts today but refuses a join date in the future', () => {
    const today = new Date().toISOString().slice(0, 10)
    expect(parseProfileCreate({ ...validProfile, joinedOn: today }).ok).toBe(true)
    expect(reasons(parseProfileCreate({ ...validProfile, joinedOn: '2999-01-01' }))).toEqual({
      joinedOn: 'FUTURE_DATE',
    })
  })

  // A malformed date keeps its own reason: telling someone their typo is
  // "in the future" would send them looking at the calendar instead of the
  // format.
  it('does not call a malformed date a future one', () => {
    expect(reasons(parseProfileCreate({ ...validProfile, joinedOn: '2999-13-01' }))).toEqual({
      joinedOn: 'EXPECTED_ISO_DATE',
    })
  })

  it('rejects a body that is not an object', () => {
    expect(parseProfileCreate('niraj').ok).toBe(false)
    expect(parseProfileCreate(null).ok).toBe(false)
    expect(parseProfileCreate([]).ok).toBe(false)
  })
})

describe('parseProfilePatch', () => {
  it('carries only the keys that were supplied', () => {
    const result = parseProfilePatch({ bio: 'Small sharp tools.' })
    expect(result.ok && result.value).toEqual({ bio: 'Small sharp tools.' })
  })

  it('accepts an empty patch', () => {
    expect(parseProfilePatch({})).toEqual({ ok: true, value: {} })
  })

  // `null` clears a column; absent leaves it alone. The distinction is the
  // whole reason the reader returns undefined for "not supplied".
  it('separates clearing a field from omitting it', () => {
    expect(parseProfilePatch({ title: null })).toEqual({ ok: true, value: { title: null } })
    expect(parseProfilePatch({ title: '  ' })).toEqual({ ok: true, value: { title: null } })

    const omitted = parseProfilePatch({})
    expect(omitted.ok && 'title' in omitted.value).toBe(false)
  })

  it('refuses a future join date on a patch too', () => {
    expect(reasons(parseProfilePatch({ joinedOn: '2999-01-01' }))).toEqual({
      joinedOn: 'FUTURE_DATE',
    })
    expect(parseProfilePatch({ joinedOn: '2021-03-01' })).toEqual({
      ok: true,
      value: { joinedOn: '2021-03-01' },
    })
  })

  it('ignores attempts to rewrite the handle or kind', () => {
    const result = parseProfilePatch({ handle: 'someone-else', kind: 'ORG', bio: 'hi' })
    expect(result.ok && result.value).toEqual({ bio: 'hi' })
  })

  it('validates comms entries and points at the offending index', () => {
    const result = parseProfilePatch({
      comms: [
        { label: 'GITHUB', handle: 'Niraj-Kamdar' },
        { label: 'X' },
      ],
    })
    expect(reasons(result)).toEqual({ 'comms[1].handle': 'REQUIRED' })
  })

  it('caps the number of comms', () => {
    const comms = Array.from({ length: 13 }, (_, i) => ({ label: `L${i}`, handle: `h${i}` }))
    expect(reasons(parseProfilePatch({ comms }))).toEqual({ comms: 'TOO_MANY_ITEMS' })
  })

  it('keeps the card pin and caps how many carry it', () => {
    const pin = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ label: `L${i}`, handle: `h${i}`, pinned: true }))

    const ok = parseProfilePatch({ comms: pin(MAX_PINNED_COMMS) })
    expect(ok.ok && ok.value.comms?.every((comm) => comm.pinned)).toBe(true)

    expect(reasons(parseProfilePatch({ comms: pin(MAX_PINNED_COMMS + 1) }))).toEqual({
      comms: 'TOO_MANY_PINNED',
    })
  })

  // Absent and false mean the same thing to the card, so only the flag that is
  // set is stored — an unpinned row should not gain a key it never had.
  it('omits the pin rather than storing false', () => {
    const result = parseProfilePatch({ comms: [{ label: 'X', handle: 'niraj', pinned: false }] })
    expect(result.ok && result.value.comms).toEqual([{ label: 'X', handle: 'niraj' }])
  })

  it('takes the banner config as an opaque object but caps its size', () => {
    expect(parseProfilePatch({ bannerConfig: { introText: 'Hey' } })).toEqual({
      ok: true,
      value: { bannerConfig: { introText: 'Hey' } },
    })
    expect(reasons(parseProfilePatch({ bannerConfig: { blob: 'x'.repeat(9000) } }))).toEqual({
      bannerConfig: 'TOO_LARGE',
    })
  })
})

describe('parseQuestCreate', () => {
  const validQuest = { type: 'PROJECT', status: 'SHIPPED', title: 'GIFTRO' }

  it('accepts a minimal quest', () => {
    expect(parseQuestCreate(validQuest)).toEqual({ ok: true, value: validQuest })
  })

  it('names every missing required field at once', () => {
    expect(reasons(parseQuestCreate({}))).toEqual({
      type: 'REQUIRED',
      status: 'REQUIRED',
      title: 'REQUIRED',
    })
  })

  // The mockup renders 'IN PROGRESS' with a space; the column stores the
  // underscored form, and the API speaks the column's language.
  it('takes the underscored status, not the rendered one', () => {
    expect(parseQuestCreate({ ...validQuest, status: 'IN_PROGRESS' }).ok).toBe(true)
    expect(reasons(parseQuestCreate({ ...validQuest, status: 'IN PROGRESS' }))).toEqual({
      status: 'NOT_ALLOWED',
    })
  })
})

describe('parseQuestPatch', () => {
  it('drops blank stack entries and caps the rest', () => {
    expect(parseQuestPatch({ stack: ['React', '  ', 'Canvas'] })).toEqual({
      ok: true,
      value: { stack: ['React', 'Canvas'] },
    })
    expect(reasons(parseQuestPatch({ stack: Array(9).fill('x') }))).toEqual({
      stack: 'TOO_MANY_ITEMS',
    })
  })

  it('keeps schemeless links, because that is what users type', () => {
    expect(parseQuestPatch({ link: 'github.com/Niraj-Kamdar/giftro' })).toEqual({
      ok: true,
      value: { link: 'github.com/Niraj-Kamdar/giftro' },
    })
    expect(parseQuestPatch({ link: 'https://niraj.dev' }).ok).toBe(true)
  })

  // The one link failure that is not cosmetic: this string may end up in an href.
  it('rejects a link with a non-web scheme', () => {
    expect(reasons(parseQuestPatch({ link: 'javascript:alert(1)' }))).toEqual({
      link: 'UNSUPPORTED_SCHEME',
    })
    expect(reasons(parseQuestPatch({ link: 'data:text/html,<script>' }))).toEqual({
      link: 'UNSUPPORTED_SCHEME',
    })
  })

  it('requires pinned to be a boolean rather than a truthy value', () => {
    expect(parseQuestPatch({ pinned: true })).toEqual({ ok: true, value: { pinned: true } })
    expect(reasons(parseQuestPatch({ pinned: 1 }))).toEqual({ pinned: 'EXPECTED_BOOLEAN' })
  })
})
