// Webhook signing is a contract with somebody else's server, so these tests
// pin the exact header construction and the rejection cases a receiver must
// implement: tampered body, wrong secret, stale timestamp, malformed header.

import { describe, expect, it } from 'vitest'
import {
  hmacSha256Hex,
  parseSignatureHeader,
  signWebhookPayload,
  signatureHeader,
  verifyWebhookSignature,
} from '../../src/lib/webhook/sign'
import {
  isBlockedWebhookHost,
  parseWebhookCreate,
  validateWebhookUrl,
} from '../../src/lib/webhook/api'

const SECRET = 'whsec_test_0123456789abcdef'
const PAYLOAD = JSON.stringify({
  id: 'evt_1',
  type: 'badge.issued',
  data: { badge: { id: 'b1' } },
})
const NOW = 1_700_000_000_000
const TIMESTAMP = Math.floor(NOW / 1000)

describe('HMAC-SHA256', () => {
  it('matches the published test vector', async () => {
    // classic HMAC-SHA256("key", "The quick brown fox jumps over the lazy dog")
    expect(await hmacSha256Hex('key', 'The quick brown fox jumps over the lazy dog')).toBe(
      'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
    )
  })

  it('signs the timestamp and the raw body, not the body alone', async () => {
    const signature = await signWebhookPayload(SECRET, PAYLOAD, TIMESTAMP)
    expect(signature).toBe(await hmacSha256Hex(SECRET, `${TIMESTAMP}.${PAYLOAD}`))
    expect(signature).not.toBe(await hmacSha256Hex(SECRET, PAYLOAD))
    expect(signature).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('the signature header', () => {
  it('round-trips as t=<seconds>,v1=<hex>', async () => {
    const signature = await signWebhookPayload(SECRET, PAYLOAD, TIMESTAMP)
    const header = signatureHeader(TIMESTAMP, signature)

    expect(header).toBe(`t=${TIMESTAMP},v1=${signature}`)
    expect(parseSignatureHeader(header)).toEqual({ timestamp: TIMESTAMP, signatures: [signature] })
  })

  it('rejects a header with no timestamp or no usable v1', () => {
    expect(parseSignatureHeader('')).toBeNull()
    expect(parseSignatureHeader('v1=deadbeef')).toBeNull()
    expect(parseSignatureHeader('t=123')).toBeNull()
    expect(parseSignatureHeader('t=0,v1=deadbeef')).toBeNull()
    expect(parseSignatureHeader(`t=${TIMESTAMP},v1=not-hex`)).toBeNull()
  })
})

describe('verification', () => {
  const sign = async () => {
    const signature = await signWebhookPayload(SECRET, PAYLOAD, TIMESTAMP)
    return signatureHeader(TIMESTAMP, signature)
  }

  it('accepts what it signed', async () => {
    expect(
      await verifyWebhookSignature({
        secret: SECRET,
        payload: PAYLOAD,
        header: await sign(),
        now: NOW,
      }),
    ).toBe(true)
  })

  it('rejects a tampered body, a wrong secret and a stale timestamp', async () => {
    const header = await sign()

    expect(
      await verifyWebhookSignature({
        secret: SECRET,
        payload: PAYLOAD.replace('b1', 'b2'),
        header,
        now: NOW,
      }),
    ).toBe(false)

    expect(
      await verifyWebhookSignature({
        secret: 'whsec_a_different_secret',
        payload: PAYLOAD,
        header,
        now: NOW,
      }),
    ).toBe(false)

    // Five minutes is the tolerance; one second past it fails.
    expect(
      await verifyWebhookSignature({
        secret: SECRET,
        payload: PAYLOAD,
        header,
        now: NOW + 301_000,
      }),
    ).toBe(false)
  })

  it('accepts any matching v1 among several (forward-compatible)', async () => {
    const signature = await signWebhookPayload(SECRET, PAYLOAD, TIMESTAMP)
    const header = `t=${TIMESTAMP},v2=whatever,v1=${signature}`

    expect(
      await verifyWebhookSignature({ secret: SECRET, payload: PAYLOAD, header, now: NOW }),
    ).toBe(true)
  })
})

describe('webhook URL policy', () => {
  it('accepts public http(s), normalised', () => {
    expect(validateWebhookUrl('https://example.com/hooks/giftro')).toEqual({
      ok: true,
      url: 'https://example.com/hooks/giftro',
    })
    expect(validateWebhookUrl('http://example.com/hook', false).ok).toBe(true)
    // http is dev-only; production requires https.
    expect(validateWebhookUrl('http://example.com/hook', true)).toEqual({
      ok: false,
      reason: 'INSECURE',
    })
  })

  it('refuses other schemes, credentials and loopback/private hosts', () => {
    expect(validateWebhookUrl('ftp://example.com/hook')).toEqual({
      ok: false,
      reason: 'UNSUPPORTED_SCHEME',
    })
    expect(validateWebhookUrl('https://user:pass@example.com/hook')).toEqual({
      ok: false,
      reason: 'NOT_ALLOWED',
    })
    for (const host of [
      'localhost',
      'app.localhost',
      '127.0.0.1',
      '169.254.169.254',
      '10.0.0.1',
      '192.168.1.1',
      '172.20.0.1',
      'service.local',
      '[::1]',
      '[::ffff:127.0.0.1]',
    ]) {
      expect(validateWebhookUrl(`https://${host}/hook`), host).toEqual({
        ok: false,
        reason: 'NOT_ALLOWED',
      })
    }
  })

  it('classifies hosts the same way on its own', () => {
    expect(isBlockedWebhookHost('example.com')).toBe(false)
    expect(isBlockedWebhookHost('LOCALHOST')).toBe(true)
    expect(isBlockedWebhookHost('[::1]')).toBe(true)
  })

  it('parses a create body, defaulting to every event', () => {
    const parsed = parseWebhookCreate({ url: 'https://example.com/hook' })
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value.events).toEqual(['badge.issued', 'profile.updated'])

    const bad = parseWebhookCreate({ url: 'https://example.com/hook', events: ['nope'] })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.errors).toContainEqual({ field: 'events', reason: 'NOT_ALLOWED' })
  })

  it('rejects a short caller-chosen secret', () => {
    const parsed = parseWebhookCreate({ url: 'https://example.com/hook', secret: 'short' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.errors).toContainEqual({ field: 'secret', reason: 'TOO_SHORT' })
  })
})
