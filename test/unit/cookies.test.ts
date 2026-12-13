/**
 * What the session (and nonce) cookies actually carry.
 *
 * These are security attributes, not formatting: host-only keeps the session
 * off every other subdomain, HttpOnly keeps it away from scripts, SameSite=Lax
 * is what stops a cross-site POST riding it, and Secure must follow the
 * request's scheme rather than the deployment's hopes.
 */

import { describe, expect, it } from 'vitest'
import {
  clearSessionCookie,
  cookieOptionsFromRequest,
  serializeCookie,
  sessionCookie,
} from '../../src/lib/auth/session'
import { handleNonce } from '../../src/lib/api/session'

const https = () => new Request('https://giftro.fun/api/auth/nonce', { method: 'POST' })
const http = () => new Request('http://localhost:4321/api/auth/nonce', { method: 'POST' })

function attributes(cookie: string): string[] {
  return cookie.split(';').map((part) => part.trim())
}

describe('cookieOptionsFromRequest', () => {
  it('marks the cookie Secure only on https', () => {
    expect(cookieOptionsFromRequest(https())).toEqual({ secure: true })
    expect(cookieOptionsFromRequest(http())).toEqual({ secure: false })
  })
})

describe('sessionCookie', () => {
  it('is host-only, HttpOnly, Lax and path-scoped', () => {
    const cookie = sessionCookie('a.b.c', { secure: true })
    const parts = attributes(cookie)

    expect(parts[0]).toBe('giftro-session=a.b.c')
    expect(parts).toContain('Path=/')
    expect(parts).toContain('HttpOnly')
    expect(parts).toContain('SameSite=Lax')
    expect(parts).toContain('Secure')
    // Host-only: no Domain attribute at all, deliberately. See session.ts.
    expect(parts.some((part) => part.startsWith('Domain='))).toBe(false)
  })

  it('drops Secure when the request was plain http', () => {
    expect(attributes(sessionCookie('a.b.c', { secure: false }))).not.toContain('Secure')
  })

  it('lives for 30 days', () => {
    expect(attributes(sessionCookie('a.b.c', { secure: true }))).toContain(
      `Max-Age=${60 * 60 * 24 * 30}`,
    )
  })
})

describe('clearSessionCookie', () => {
  it('expires immediately but keeps the same scope and flags', () => {
    const parts = attributes(clearSessionCookie({ secure: true }))
    expect(parts[0]).toBe('giftro-session=')
    expect(parts).toContain('Max-Age=0')
    expect(parts).toContain('Path=/')
    expect(parts).toContain('HttpOnly')
    expect(parts).toContain('SameSite=Lax')
    expect(parts).toContain('Secure')
    expect(parts.some((part) => part.startsWith('Domain='))).toBe(false)
  })
})

describe('serializeCookie', () => {
  it('encodes the value and omits flags that were not asked for', () => {
    const cookie = serializeCookie('name', 'a b;c', { maxAge: 60 })
    expect(cookie).toBe('name=a%20b%3Bc; Path=/; Max-Age=60')
  })
})

describe('the nonce cookie', () => {
  it('is HttpOnly, Lax and Secure only over https', () => {
    for (const [request, secure] of [
      [https(), true],
      [http(), false],
    ] as const) {
      const setCookie = handleNonce(request).headers.getSetCookie()
      const parts = attributes(setCookie[0])

      expect(parts[0]).toMatch(/^giftro-nonce=/)
      expect(parts).toContain('HttpOnly')
      expect(parts).toContain('SameSite=Lax')
      expect(parts).toContain('Path=/')
      expect(parts).toContain(`Max-Age=${5 * 60}`)
      expect(parts.includes('Secure')).toBe(secure)
    }
  })
})
