import { describe, expect, it } from 'vitest'
import { cleanInput, cleanText } from '../../src/lib/validation/text'
import { parseProfilePatch } from '../../src/lib/validation/profile'

describe('cleanText', () => {
  it('leaves ordinary text alone', () => {
    expect(cleanText('Niraj Kamdar')).toBe('Niraj Kamdar')
  })

  it('collapses every kind of whitespace, newlines included', () => {
    expect(cleanText('  builder\n\nof   things\t ')).toBe('builder of things')
    expect(cleanText('non breaking em')).toBe('non breaking em')
  })

  it('drops characters that do not draw', () => {
    expect(cleanText('ni​raj﻿')).toBe('niraj')
    expect(cleanText('ab')).toBe('ab')
  })

  // The reason this exists: an RTL override makes a stored handle render as
  // something else entirely, on the sheet and on the card alike.
  it('drops bidi overrides', () => {
    expect(cleanText('‮gnirts')).toBe('gnirts')
  })

  it('normalises to NFC so one glyph counts once', () => {
    expect(cleanText('é')).toBe('é')
  })
})

describe('cleanInput', () => {
  it('keeps the trailing space that a typist is mid-way through', () => {
    expect(cleanInput('builder ')).toBe('builder ')
  })

  it('still refuses a leading one', () => {
    expect(cleanInput('  builder')).toBe('builder')
  })
})

describe('field reading', () => {
  it('cleans before it measures, so padding cannot buy length', () => {
    const bio = `${'a'.repeat(280)}${'​'.repeat(40)}`
    const result = parseProfilePatch({ bio })
    expect(result.ok && result.value.bio).toBe('a'.repeat(280))
  })

  it('treats an invisible-only string as empty', () => {
    const result = parseProfilePatch({ title: '​​' })
    expect(result.ok && result.value.title).toBeNull()
  })
})
