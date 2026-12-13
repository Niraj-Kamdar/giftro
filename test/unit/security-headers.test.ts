/**
 * The CSP is an allowlist, so the thing worth pinning is that it stays one:
 * the origins the app actually talks to are present, the escapes that are only
 * justified in dev are absent from the production policy, and HSTS never
 * appears on the local http server.
 */

import { describe, expect, it } from 'vitest'
import { applySecurityHeaders, securityHeaders } from '../../src/lib/security/headers'

const prod = () => securityHeaders({ dev: false, prod: true })
const dev = () => securityHeaders({ dev: true, prod: false })

function directive(csp: string, name: string): string {
  const found = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === name || part.startsWith(`${name} `))
  return found ?? ''
}

describe('securityHeaders', () => {
  it('locks the document down: no framing, no plugins, same-origin forms', () => {
    const csp = prod()['content-security-policy']
    expect(directive(csp, 'default-src')).toBe("default-src 'self'")
    expect(directive(csp, 'frame-ancestors')).toBe("frame-ancestors 'none'")
    expect(directive(csp, 'object-src')).toBe("object-src 'none'")
    expect(directive(csp, 'base-uri')).toBe("base-uri 'self'")
    expect(directive(csp, 'form-action')).toBe("form-action 'self'")
  })

  it('allows everything the app actually loads', () => {
    const csp = prod()['content-security-policy']

    // Astro's inline hydration scripts and styles, and WASM for the wallet/GIF.
    expect(directive(csp, 'script-src')).toContain("'unsafe-inline'")
    expect(directive(csp, 'script-src')).toContain("'wasm-unsafe-eval'")
    expect(directive(csp, 'style-src')).toContain("'unsafe-inline'")

    // Privy, the Solana RPC and CoinGecko.
    expect(directive(csp, 'script-src')).toContain('https://*.privy.io')
    expect(directive(csp, 'connect-src')).toContain('https://*.privy.io')
    expect(directive(csp, 'connect-src')).toContain('https://*.helius-rpc.com')
    expect(directive(csp, 'connect-src')).toContain('https://*.solana.com')
    expect(directive(csp, 'connect-src')).toContain('https://*.coingecko.com')
    expect(directive(csp, 'frame-src')).toContain('https://*.privy.io')

    // Every font is self-hosted now, so no Google Fonts origin is allowed.
    expect(directive(csp, 'style-src')).not.toContain('fonts.googleapis.com')
    expect(directive(csp, 'font-src')).not.toContain('fonts.gstatic.com')
    expect(directive(csp, 'font-src')).toContain("'self'")
  })

  it('does not ship the dev escapes to production', () => {
    const csp = prod()['content-security-policy']
    expect(directive(csp, 'script-src')).not.toContain("'unsafe-eval'")
    expect(directive(csp, 'connect-src')).not.toContain('ws://localhost')
  })

  it('keeps HMR working in dev and HSTS out of it', () => {
    const headers = dev()
    expect(directive(headers['content-security-policy'], 'script-src')).toContain("'unsafe-eval'")
    expect(directive(headers['content-security-policy'], 'connect-src')).toContain(
      'ws://localhost:*',
    )
    expect(headers['strict-transport-security']).toBeUndefined()
  })

  it('sends HSTS only in production', () => {
    expect(prod()['strict-transport-security']).toContain('max-age=31536000')
    expect(dev()['strict-transport-security']).toBeUndefined()
  })

  it('includes the standard companion headers', () => {
    const headers = prod()
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['permissions-policy']).toContain('camera=()')
    expect(headers['x-frame-options']).toBe('DENY')
  })
})

describe('framing for the embed widget', () => {
  const embed = () => securityHeaders({ dev: false, prod: true, pathname: '/embed/niraj' })

  it('allows framing on /embed/* and drops X-Frame-Options there', () => {
    const headers = embed()
    expect(directive(headers['content-security-policy'], 'frame-ancestors')).toBe(
      'frame-ancestors *',
    )
    expect(headers['x-frame-options']).toBeUndefined()
  })

  it('keeps every other directive identical to the strict policy', () => {
    const strict = prod()['content-security-policy']
    const relaxed = embed()['content-security-policy']

    // Only frame-ancestors may differ -- the relaxation must not leak into
    // script-src, connect-src or anything else.
    const withoutFraming = (csp: string) =>
      csp
        .split(';')
        .map((part) => part.trim())
        .filter((part) => !part.startsWith('frame-ancestors'))
        .join('; ')

    expect(withoutFraming(relaxed)).toBe(withoutFraming(strict))
  })

  it('never relaxes the sheet, the editor or a lookalike path', () => {
    for (const pathname of ['/', '/niraj', '/niraj/edit', '/embedding', '/embeds']) {
      const headers = securityHeaders({ dev: false, prod: true, pathname })
      expect(directive(headers['content-security-policy'], 'frame-ancestors')).toBe(
        "frame-ancestors 'none'",
      )
      expect(headers['x-frame-options']).toBe('DENY')
    }
  })
})

describe('applySecurityHeaders', () => {
  it('adds the headers to a plain response', () => {
    const response = applySecurityHeaders(new Response('ok'), { dev: false, prod: true })
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('strict-transport-security')).toContain('max-age=')
  })

  it('uses the path to relax framing for the embed route only', () => {
    const embed = applySecurityHeaders(new Response('ok'), {
      dev: false,
      prod: true,
      pathname: '/embed/niraj',
    })
    expect(embed.headers.get('content-security-policy')).toContain('frame-ancestors *')
    expect(embed.headers.get('x-frame-options')).toBeNull()

    const sheet = applySecurityHeaders(new Response('ok'), {
      dev: false,
      prod: true,
      pathname: '/niraj',
    })
    expect(sheet.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(sheet.headers.get('x-frame-options')).toBe('DENY')
  })

  it('does not overwrite a header the route set itself', () => {
    const response = applySecurityHeaders(
      new Response('ok', { headers: { 'referrer-policy': 'no-referrer' } }),
      { dev: false, prod: true },
    )
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('reaches immutable redirect responses too', () => {
    // Response.redirect has an immutable header guard, the case the fallback in
    // applySecurityHeaders exists for.
    const redirect = Response.redirect('https://giftro.fun/new', 302)
    const response = applySecurityHeaders(redirect, { dev: false, prod: true })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://giftro.fun/new')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'")
  })

  it('preserves a body and its status', async () => {
    const response = applySecurityHeaders(
      new Response(JSON.stringify({ ok: true }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '7' },
      }),
      { dev: true, prod: false },
    )
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('7')
    expect(await response.json()).toEqual({ ok: true })
  })
})
