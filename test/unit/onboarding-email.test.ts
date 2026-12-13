import { describe, expect, it } from 'vitest'
import { MAX_EMAIL_LENGTH, normalizeEmail, validateEmail } from '../../src/lib/onboarding/email'

const reason = (raw: string) => {
  const result = validateEmail(raw)
  return result.ok ? 'OK' : result.reason
}

describe('validateEmail', () => {
  it('accepts an ordinary address and folds case', () => {
    const result = validateEmail('  GM@You.DEV ')
    expect(result).toEqual({ ok: true, email: 'gm@you.dev' })
  })

  it('treats empty (and whitespace) as missing rather than invalid', () => {
    expect(reason('')).toBe('REQUIRED')
    expect(reason('   ')).toBe('REQUIRED')
  })

  it('refuses an address longer than the DNS limit', () => {
    const long = `${'a'.repeat(64)}@${'b'.repeat(200)}.dev`
    expect(long.length).toBeGreaterThan(MAX_EMAIL_LENGTH)
    expect(reason(long)).toBe('TOO_LONG')
  })

  it.each([
    ['no at sign', 'you.dev'],
    ['two at signs', 'a@b@c.dev'],
    ['nothing local', '@you.dev'],
    ['nothing after the at', 'you@'],
    ['no dot in the domain', 'you@localhost'],
    ['a trailing dot', 'you@you.dev.'],
    ['a label starting with a hyphen', 'you@-you.dev'],
    ['a numeric tld', 'you@you.123'],
    ['a space in the local part', 'you you@you.dev'],
    ['consecutive dots', 'you..you@you.dev'],
    ['a leading dot', '.you@you.dev'],
  ])('rejects %s', (_label, raw) => {
    expect(reason(raw)).toBe('INVALID')
  })

  it('normalises the same way it validates', () => {
    expect(normalizeEmail('  GM@You.DEV ')).toBe('gm@you.dev')
  })
})
