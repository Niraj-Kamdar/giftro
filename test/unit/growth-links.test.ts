/**
 * F-105: the short-link allowlist is the security boundary of the redirect.
 * These are the cases that turn a public /go/<code> into an open redirect or a
 * probe of a private network if they regress.
 */

import { describe, expect, it } from 'vitest'
import { isSafeTargetUrl, parseShortTarget } from '../../src/lib/growth/links'

describe('isSafeTargetUrl', () => {
  it('allows a public https URL', () => {
    expect(isSafeTargetUrl('https://example.com/work?x=1#y')).toBe(true)
    expect(isSafeTargetUrl('https://sub.example.co.uk/')).toBe(true)
  })

  it.each([
    ['http', 'http://example.com/'],
    ['a javascript scheme', 'javascript:alert(1)'],
    ['a data scheme', 'data:text/html,<script>x</script>'],
    ['a relative path', '//example.com/'],
    ['a bare host', 'example.com'],
  ])('refuses %s', (_name, url) => {
    expect(isSafeTargetUrl(url)).toBe(false)
  })

  it.each([
    ['localhost', 'https://localhost/x'],
    ['a localhost subdomain', 'https://app.localhost/x'],
    ['loopback', 'https://127.0.0.1/x'],
    ['the loopback as an integer', 'https://2130706433/x'],
    ['the loopback in hex', 'https://0x7f.0.0.1/x'],
    ['a private /8', 'https://10.1.2.3/x'],
    ['a private /12', 'https://172.16.0.1/x'],
    ['a private /16', 'https://192.168.1.1/x'],
    ['link-local', 'https://169.254.169.254/latest/meta-data'],
    ['CGNAT', 'https://100.64.0.1/x'],
    ['IPv6 loopback', 'https://[::1]/x'],
    ['IPv6 unique-local', 'https://[fd00::1]/x'],
    ['IPv6 link-local', 'https://[fe80::1]/x'],
    ['IPv4-mapped loopback', 'https://[::ffff:127.0.0.1]/x'],
    ['a .local name', 'https://printer.local/x'],
    ['an .internal name', 'https://metadata.google.internal/x'],
    ['a single-label host', 'https://intranet/x'],
    ['embedded credentials', 'https://user:pass@example.com/x'],
  ])('refuses %s', (_name, url) => {
    expect(isSafeTargetUrl(url)).toBe(false)
  })
})

describe('parseShortTarget', () => {
  it('reads a handle, with or without @', () => {
    expect(parseShortTarget('niraj')).toEqual({
      ok: true,
      target: { kind: 'profile', handle: 'niraj' },
    })
    expect(parseShortTarget('@NIRAJ')).toEqual({
      ok: true,
      target: { kind: 'profile', handle: 'niraj' },
    })
  })

  it('reads an allowed https URL', () => {
    expect(parseShortTarget('https://example.com/x')).toEqual({
      ok: true,
      target: { kind: 'url', url: 'https://example.com/x' },
    })
  })

  it('treats a scheme as a URL, so javascript: is refused rather than trimmed into a handle', () => {
    const result = parseShortTarget('javascript:alert(1)')
    expect(result).toEqual({ ok: false, reason: 'UNSAFE_URL' })
  })

  it('refuses a reserved handle and a malformed one', () => {
    expect(parseShortTarget('admin')).toEqual({ ok: false, reason: 'RESERVED' })
    expect(parseShortTarget('not a handle')).toEqual({ ok: false, reason: 'CHARSET' })
  })

  it('refuses an empty or non-string target', () => {
    expect(parseShortTarget('   ')).toEqual({ ok: false, reason: 'REQUIRED' })
    expect(parseShortTarget(42)).toEqual({ ok: false, reason: 'EXPECTED_STRING' })
  })
})
