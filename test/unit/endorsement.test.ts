import { describe, expect, it } from 'vitest'
import {
  MAX_ENDORSEMENT_LENGTH,
  parseEndorsementCreate,
  parseEndorsementVisibility,
} from '../../src/lib/validation/endorsement'

describe('parseEndorsementCreate', () => {
  it('accepts a body up to the cap', () => {
    expect(parseEndorsementCreate({ body: '  Ships small things.  ' })).toEqual({
      ok: true,
      value: { body: 'Ships small things.' },
    })
    expect(parseEndorsementCreate({ body: 'a'.repeat(MAX_ENDORSEMENT_LENGTH) }).ok).toBe(true)
  })

  it('rejects one character over the cap', () => {
    const parsed = parseEndorsementCreate({ body: 'a'.repeat(MAX_ENDORSEMENT_LENGTH + 1) })
    expect(parsed).toMatchObject({ ok: false })
    if (!parsed.ok) expect(parsed.errors).toContainEqual({ field: 'body', reason: 'TOO_LONG' })
  })

  it('requires a non-empty body', () => {
    expect(parseEndorsementCreate({})).toMatchObject({
      ok: false,
      errors: [{ field: 'body', reason: 'REQUIRED' }],
    })
    expect(parseEndorsementCreate({ body: '   ' })).toMatchObject({
      ok: false,
      errors: [{ field: 'body', reason: 'EMPTY' }],
    })
    expect(parseEndorsementCreate({ body: 42 })).toMatchObject({
      ok: false,
      errors: [{ field: 'body', reason: 'EXPECTED_STRING' }],
    })
  })

  it('counts what draws, not invisible padding', () => {
    // A zero-width space is not a character a reader sees, so a body padded
    // with them must not be rejected for length.
    const padded = `\u200b${'a'.repeat(MAX_ENDORSEMENT_LENGTH)}\u200b`
    expect(parseEndorsementCreate({ body: padded })).toMatchObject({ ok: true })
  })
})

describe('parseEndorsementVisibility', () => {
  it('reads the boolean both ways', () => {
    expect(parseEndorsementVisibility({ hidden: true })).toEqual({
      ok: true,
      value: { hidden: true },
    })
    expect(parseEndorsementVisibility({ hidden: false })).toEqual({
      ok: true,
      value: { hidden: false },
    })
  })

  it('requires it to be a boolean', () => {
    expect(parseEndorsementVisibility({})).toMatchObject({
      ok: false,
      errors: [{ field: 'hidden', reason: 'REQUIRED' }],
    })
    expect(parseEndorsementVisibility({ hidden: 'yes' })).toMatchObject({
      ok: false,
      errors: [{ field: 'hidden', reason: 'EXPECTED_BOOLEAN' }],
    })
  })
})
