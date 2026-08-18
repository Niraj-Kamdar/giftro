import { describe, expect, it } from 'vitest'
import { normalizeHandle, validateHandle } from '../../src/lib/validation/handle'

describe('normalizeHandle', () => {
  it('folds case and trims surrounding space', () => {
    expect(normalizeHandle('  NiRaJ  ')).toBe('niraj')
  })

  it('folds fullwidth characters to plain ASCII', () => {
    expect(normalizeHandle('ｎｉｒａｊ')).toBe('niraj')
  })

  it('folds styled mathematical letters to plain ASCII', () => {
    expect(normalizeHandle('𝗇𝗂𝗋𝖺𝗃')).toBe('niraj')
  })
})

describe('validateHandle', () => {
  it('accepts the normalised form', () => {
    expect(validateHandle('SuperTeam-TH')).toEqual({ ok: true, handle: 'superteam-th' })
  })

  it('accepts digits and internal hyphens', () => {
    expect(validateHandle('web3-guild-42')).toEqual({ ok: true, handle: 'web3-guild-42' })
  })

  // The whole reason normalisation happens before the charset check: NFKC does
  // not touch Cyrillic, so 'а' survives to be rejected here rather than
  // silently claiming a handle that reads as an existing one.
  it('rejects non-ASCII lookalikes', () => {
    expect(validateHandle('nirаj')).toEqual({ ok: false, reason: 'CHARSET' })
    expect(validateHandle('niraj😀')).toEqual({ ok: false, reason: 'CHARSET' })
  })

  it('rejects characters that would break routing', () => {
    for (const raw of ['ni/raj', 'ni raj', 'ni.raj', 'ni_raj', 'ni?raj']) {
      expect(validateHandle(raw)).toEqual({ ok: false, reason: 'CHARSET' })
    }
  })

  it('rejects leading and trailing hyphens', () => {
    expect(validateHandle('-niraj')).toEqual({ ok: false, reason: 'EDGE_HYPHEN' })
    expect(validateHandle('niraj-')).toEqual({ ok: false, reason: 'EDGE_HYPHEN' })
  })

  it('enforces length bounds', () => {
    expect(validateHandle('')).toEqual({ ok: false, reason: 'TOO_SHORT' })
    expect(validateHandle('n')).toEqual({ ok: false, reason: 'TOO_SHORT' })
    expect(validateHandle('ni')).toEqual({ ok: false, reason: 'TOO_SHORT' })
    expect(validateHandle('nir')).toEqual({ ok: false, reason: 'TOO_SHORT' })
    expect(validateHandle('nira')).toEqual({ ok: true, handle: 'nira' })
    expect(validateHandle('n'.repeat(33))).toEqual({ ok: false, reason: 'TOO_LONG' })
    expect(validateHandle('n'.repeat(32))).toEqual({ ok: true, handle: 'n'.repeat(32) })
  })

  it('rejects reserved names, case-insensitively', () => {
    for (const raw of ['Edit', 'giftro', 'PREVIEW', 'admin']) {
      expect(validateHandle(raw)).toEqual({ ok: false, reason: 'RESERVED' })
    }
  })

  // Some reserved names are already unreachable on charset or length grounds.
  // They stay in the set as documentation of intent; the earlier check simply
  // gets there first, and the reason reflects that rather than the list.
  it('reports the earlier failure for reserved names another rule already blocks', () => {
    expect(validateHandle('_astro')).toEqual({ ok: false, reason: 'CHARSET' })
    expect(validateHandle('api')).toEqual({ ok: false, reason: 'TOO_SHORT' })
  })

  // Documented gap, not an oversight: ASCII confusables need a skeleton
  // comparison against handles that already exist, which is a lookup rather
  // than a pure function. Pinned so the day it changes, this test fails.
  it('does NOT yet catch ASCII confusables', () => {
    expect(validateHandle('nlraj').ok).toBe(true)
    expect(validateHandle('rniraj').ok).toBe(true)
  })
})
