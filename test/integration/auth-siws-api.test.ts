/**
 * Nonce → verify → cookie, exercised end to end against real signatures.
 * `test/unit/siws.test.ts` covers the pure message/signature logic; this is
 * the request-level behaviour that only exists once a nonce cookie and a
 * request host are in the picture — nonce reuse, a missing nonce cookie, a
 * message signed for the wrong domain.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { env } from 'cloudflare:workers'
import { handleGetSession } from '../../src/lib/api/auth'
import { handleNonce, handleVerify } from '../../src/lib/api/session'
import { buildSiwsMessage } from '../../src/lib/auth/siws'
import type { SessionConfig } from '../../src/lib/auth/session'
import type { KvLike } from '../../src/lib/security/kv'
import { expectStatus, truncate, type ApiErrorBody } from '../helpers/api'
import { memoryKv } from '../helpers/kv'

const db = () => env.DB
const CONFIG: SessionConfig = { secret: 'test-session-secret' }
const HOST = 'giftro.fun'
const ORIGIN = `https://${HOST}`

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function base58Encode(bytes: Uint8Array): string {
  let value = 0n
  for (const byte of bytes) value = value * 256n + BigInt(byte)

  let out = ''
  while (value > 0n) {
    out = BASE58_ALPHABET[Number(value % 58n)] + out
    value /= 58n
  }
  for (const byte of bytes) {
    if (byte !== 0) break
    out = `1${out}`
  }
  return out || '1'
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function generateWallet() {
  const keys = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))
  return { keys, address: base58Encode(raw) }
}

async function sign(message: string, privateKey: CryptoKey): Promise<string> {
  const signature = await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(message))
  return toBase64(new Uint8Array(signature))
}

function cookieValue(setCookieHeaders: string[], name: string): string | undefined {
  for (const header of setCookieHeaders) {
    const match = new RegExp(`^${name}=([^;]*)`).exec(header)
    if (match) return decodeURIComponent(match[1])
  }
  return undefined
}

/** Mints a nonce and returns everything needed to sign for it. */
async function requestNonce() {
  const response = handleNonce(new Request(`${ORIGIN}/api/auth/nonce`, { method: 'POST' }))
  const body = await expectStatus<{ nonce: string; issuedAt: string }>(response, 200)
  const cookie = cookieValue(response.headers.getSetCookie(), 'giftro-nonce')
  return { ...body, cookie: cookie! }
}

async function verifyRequest(
  message: string,
  signature: string,
  nonceCookie: string | undefined,
  nonceStore?: KvLike,
): Promise<Response> {
  return handleVerify(
    db(),
    new Request(`${ORIGIN}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(nonceCookie ? { cookie: `giftro-nonce=${nonceCookie}` } : {}),
      },
      body: JSON.stringify({ message, signature }),
    }),
    CONFIG,
    nonceStore,
  )
}

beforeEach(() => truncate(db()))

describe('nonce → verify → session cookie', () => {
  it('signs in and reports the address on GET /api/auth/session', async () => {
    const wallet = await generateWallet()
    const { nonce, issuedAt, cookie } = await requestNonce()

    const message = buildSiwsMessage({ domain: HOST, address: wallet.address, nonce, issuedAt, uri: ORIGIN })
    const signature = await sign(message, wallet.keys.privateKey)

    const response = await verifyRequest(message, signature, cookie)
    const body = await expectStatus<{ address: string; profile: null }>(response, 200)
    expect(body).toEqual({ address: wallet.address, profile: null })

    const setCookies = response.headers.getSetCookie()
    expect(cookieValue(setCookies, 'giftro-session')).toBeTruthy()
    // The nonce is spent: its cookie is cleared in the same response.
    expect(cookieValue(setCookies, 'giftro-nonce')).toBe('')

    const sessionCookie = cookieValue(setCookies, 'giftro-session')!
    const sessionResponse = await handleGetSession(
      db(),
      new Request(`${ORIGIN}/api/auth/session`, { headers: { cookie: `giftro-session=${sessionCookie}` } }),
      CONFIG,
    )
    const sessionBody = await expectStatus<{ address: string }>(sessionResponse, 200)
    expect(sessionBody.address).toBe(wallet.address)
  })

  it('rejects a verify with no nonce cookie at all', async () => {
    const wallet = await generateWallet()
    const message = buildSiwsMessage({
      domain: HOST,
      address: wallet.address,
      nonce: 'whatever',
      issuedAt: new Date().toISOString(),
      uri: ORIGIN,
    })
    const signature = await sign(message, wallet.keys.privateKey)

    const response = await verifyRequest(message, signature, undefined)
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('rejects replaying a message signed for an old, already-rotated nonce', async () => {
    const wallet = await generateWallet()
    const first = await requestNonce()
    const staleMessage = buildSiwsMessage({
      domain: HOST,
      address: wallet.address,
      nonce: first.nonce,
      issuedAt: first.issuedAt,
      uri: ORIGIN,
    })
    const staleSignature = await sign(staleMessage, wallet.keys.privateKey)

    // A fresh nonce cycle starts — the cookie now holds a different value,
    // exactly what happens whenever a client asks for a nonce a second time.
    const second = await requestNonce()

    const response = await verifyRequest(staleMessage, staleSignature, second.cookie)
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  // The cookie-clearing alone is not replay protection: a replayer is not a
  // browser and can resend the captured request verbatim. With the KV store
  // wired in (as the route does), the second send must fail.
  it('refuses a verbatim replay of a successful verify', async () => {
    const wallet = await generateWallet()
    const { nonce, issuedAt, cookie } = await requestNonce()
    const message = buildSiwsMessage({ domain: HOST, address: wallet.address, nonce, issuedAt, uri: ORIGIN })
    const signature = await sign(message, wallet.keys.privateKey)
    const store = memoryKv()

    const first = await verifyRequest(message, signature, cookie, store)
    expect(first.status).toBe(200)

    const replay = await verifyRequest(message, signature, cookie, store)
    const body = await expectStatus<ApiErrorBody>(replay, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
    expect(body.error.message).toContain('already been used')
  })

  it('keeps a failed signature from being retried with the same nonce', async () => {
    const wallet = await generateWallet()
    const impostor = await generateWallet()
    const { nonce, issuedAt, cookie } = await requestNonce()
    const message = buildSiwsMessage({ domain: HOST, address: wallet.address, nonce, issuedAt, uri: ORIGIN })
    const badSignature = await sign(message, impostor.keys.privateKey)
    const goodSignature = await sign(message, wallet.keys.privateKey)
    const store = memoryKv()

    expect((await verifyRequest(message, badSignature, cookie, store)).status).toBe(401)
    expect((await verifyRequest(message, goodSignature, cookie, store)).status).toBe(401)
  })

  it('rejects a message signed for a different domain', async () => {
    const wallet = await generateWallet()
    const { nonce, issuedAt, cookie } = await requestNonce()
    const message = buildSiwsMessage({
      domain: 'evil.example',
      address: wallet.address,
      nonce,
      issuedAt,
      uri: ORIGIN,
    })
    const signature = await sign(message, wallet.keys.privateKey)

    const response = await verifyRequest(message, signature, cookie)
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('rejects an invalid signature outright', async () => {
    const wallet = await generateWallet()
    const impostor = await generateWallet()
    const { nonce, issuedAt, cookie } = await requestNonce()
    const message = buildSiwsMessage({ domain: HOST, address: wallet.address, nonce, issuedAt, uri: ORIGIN })
    // Signed by the wrong key for the address the message claims.
    const signature = await sign(message, impostor.keys.privateKey)

    const response = await verifyRequest(message, signature, cookie)
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  // Both caps exist so an anonymous caller cannot make the regex or the
  // base64 decode chew through an arbitrarily large string.
  it('rejects an oversized message or signature before parsing it', async () => {
    const wallet = await generateWallet()
    const { nonce, issuedAt, cookie } = await requestNonce()
    const message = buildSiwsMessage({ domain: HOST, address: wallet.address, nonce, issuedAt, uri: ORIGIN })
    const signature = await sign(message, wallet.keys.privateKey)

    for (const [oversizedMessage, oversizedSignature] of [
      [`${message}${'x'.repeat(2048)}`, signature],
      [message, `${signature}${'A'.repeat(512)}`],
    ] as const) {
      const response = await verifyRequest(oversizedMessage, oversizedSignature, cookie)
      const body = await expectStatus<ApiErrorBody>(response, 400)
      expect(body.error.code).toBe('INVALID_JSON')
    }
  })
})
