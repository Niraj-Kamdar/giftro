/**
 * Sign-in-with-Solana, exercised against real signatures.
 *
 * Same shape as `test/unit/access.test.ts`: mint genuine signatures with a
 * throwaway Ed25519 key pair, then try each forgery an attacker would
 * actually reach for. The request-level checks (does the message's domain
 * match the host, was the nonce actually issued) live in
 * `handleVerify` — see `test/integration/auth-siws-api.test.ts` for those.
 */

import { describe, expect, it } from 'vitest'
import { buildSiwsMessage, isFreshIssuedAt, parseSiwsMessage, verifySiwsSignature } from '../../src/lib/auth/siws'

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

describe('buildSiwsMessage / parseSiwsMessage', () => {
  it('round-trips every field', () => {
    const message = buildSiwsMessage({
      domain: 'giftro.fun',
      address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
      nonce: 'abc123',
      issuedAt: '2026-08-17T00:00:00.000Z',
      uri: 'https://giftro.fun',
    })

    expect(parseSiwsMessage(message)).toEqual({
      domain: 'giftro.fun',
      address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
      statement: 'Sign in to Giftro.',
      uri: 'https://giftro.fun',
      version: '1',
      nonce: 'abc123',
      issuedAt: '2026-08-17T00:00:00.000Z',
    })
  })

  it('rejects text that is not shaped like a SIWS message', () => {
    expect(parseSiwsMessage('hello world')).toBeNull()
    expect(parseSiwsMessage('')).toBeNull()
  })
})

describe('verifySiwsSignature', () => {
  it('verifies a real signature from the address that produced it', async () => {
    const wallet = await generateWallet()
    const message = buildSiwsMessage({
      domain: 'giftro.fun',
      address: wallet.address,
      nonce: 'n-1',
      issuedAt: new Date().toISOString(),
      uri: 'https://giftro.fun',
    })
    const signature = await sign(message, wallet.keys.privateKey)

    expect(await verifySiwsSignature({ message, signature, address: wallet.address })).toBe(true)
  })

  it('rejects a signature checked against a different address', async () => {
    const signer = await generateWallet()
    const impostor = await generateWallet()
    const message = buildSiwsMessage({
      domain: 'giftro.fun',
      address: signer.address,
      nonce: 'n-1',
      issuedAt: new Date().toISOString(),
      uri: 'https://giftro.fun',
    })
    const signature = await sign(message, signer.keys.privateKey)

    expect(await verifySiwsSignature({ message, signature, address: impostor.address })).toBe(false)
  })

  it('rejects a message edited after signing', async () => {
    const wallet = await generateWallet()
    const message = buildSiwsMessage({
      domain: 'giftro.fun',
      address: wallet.address,
      nonce: 'n-1',
      issuedAt: new Date().toISOString(),
      uri: 'https://giftro.fun',
    })
    const signature = await sign(message, wallet.keys.privateKey)
    const edited = message.replace('n-1', 'n-2')

    expect(await verifySiwsSignature({ message: edited, signature, address: wallet.address })).toBe(
      false,
    )
  })

  it('rejects malformed base58 in the address', async () => {
    const wallet = await generateWallet()
    const message = buildSiwsMessage({
      domain: 'giftro.fun',
      address: wallet.address,
      nonce: 'n-1',
      issuedAt: new Date().toISOString(),
      uri: 'https://giftro.fun',
    })
    const signature = await sign(message, wallet.keys.privateKey)

    expect(await verifySiwsSignature({ message, signature, address: '0OIl-not-base58' })).toBe(false)
  })

  it('rejects a signature of the wrong length', async () => {
    const wallet = await generateWallet()
    const message = buildSiwsMessage({
      domain: 'giftro.fun',
      address: wallet.address,
      nonce: 'n-1',
      issuedAt: new Date().toISOString(),
      uri: 'https://giftro.fun',
    })

    expect(
      await verifySiwsSignature({ message, signature: toBase64(new Uint8Array(10)), address: wallet.address }),
    ).toBe(false)
  })

  it('rejects signature bytes that are not valid base64', async () => {
    const wallet = await generateWallet()
    expect(
      await verifySiwsSignature({ message: 'x', signature: '***not base64***', address: wallet.address }),
    ).toBe(false)
  })
})

describe('isFreshIssuedAt', () => {
  const NOW = Date.parse('2026-08-17T12:00:00.000Z')

  it('accepts an issuedAt from right now', () => {
    expect(isFreshIssuedAt(new Date(NOW).toISOString(), NOW)).toBe(true)
  })

  it('accepts a small amount of forward clock skew', () => {
    expect(isFreshIssuedAt(new Date(NOW + 30_000).toISOString(), NOW)).toBe(true)
  })

  it('rejects an issuedAt more than 5 minutes old', () => {
    expect(isFreshIssuedAt(new Date(NOW - 6 * 60 * 1000).toISOString(), NOW)).toBe(false)
  })

  it('rejects an issuedAt too far in the future to be clock skew', () => {
    expect(isFreshIssuedAt(new Date(NOW + 5 * 60 * 1000).toISOString(), NOW)).toBe(false)
  })

  it('rejects an unparseable issuedAt', () => {
    expect(isFreshIssuedAt('not a date', NOW)).toBe(false)
  })
})
