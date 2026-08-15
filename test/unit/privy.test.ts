/**
 * The wallet-ownership gate's identity source, exercised against real ES256
 * signatures — same reasoning as `access.test.ts`: mint genuine tokens with a
 * throwaway key pair, then try each forgery an attacker would reach for.
 */

import { beforeAll, describe, expect, it } from 'vitest'
import { readIdentityToken, verifyPrivyIdentityToken } from '../../src/lib/auth/privy'
import {
  encode,
  exportPrivyVerificationKey,
  generatePrivyKeyPair,
  mintPrivyToken,
  walletLinkedAccount,
} from '../helpers/privy'

const APP_ID = 'clx00000000000000000000'
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const NOW = 1_800_000_000

let keys: CryptoKeyPair
let other: CryptoKeyPair
let verificationKey: JsonWebKey

const validPayload = {
  iss: 'privy.io',
  aud: APP_ID,
  sub: 'did:privy:user-1',
  exp: NOW + 3600,
  iat: NOW - 10,
  linked_accounts: JSON.stringify([
    { type: 'email', address: 'nirajkamdar027@gmail.com' },
    walletLinkedAccount(WALLET),
  ]),
}

beforeAll(async () => {
  keys = await generatePrivyKeyPair()
  other = await generatePrivyKeyPair()
  verificationKey = await exportPrivyVerificationKey(keys.publicKey)
})

const config = () => ({ appId: APP_ID, verificationKey })
const mint = (payload: Record<string, unknown>, key: CryptoKey = keys.privateKey) =>
  mintPrivyToken(payload, { key })
const verify = (token: string) => verifyPrivyIdentityToken(token, config(), NOW)

describe('verifyPrivyIdentityToken', () => {
  it('accepts a token this app signed, and extracts the linked Solana wallet', async () => {
    const identity = await verify(await mint(validPayload))
    expect(identity).toEqual({ userId: 'did:privy:user-1', walletAddress: WALLET })
  })

  it('rejects a token minted for a different app', async () => {
    expect(await verify(await mint({ ...validPayload, aud: 'some-other-app' }))).toBeNull()
  })

  it('rejects a token signed by another key', async () => {
    expect(await verify(await mint(validPayload, other.privateKey))).toBeNull()
  })

  it('rejects a token from another issuer', async () => {
    expect(await verify(await mint({ ...validPayload, iss: 'evil.example' }))).toBeNull()
  })

  it('rejects an expired token', async () => {
    expect(await verify(await mint({ ...validPayload, exp: NOW - 3600 }))).toBeNull()
  })

  // `alg` is pinned rather than read, same reasoning as access.ts.
  it('rejects an algorithm the token chose for itself', async () => {
    const token = await mint(validPayload)
    const [, payload, signature] = token.split('.')

    for (const alg of ['none', 'HS256']) {
      const header = encode({ alg, typ: 'JWT' })
      expect(await verify(`${header}.${payload}.${signature}`)).toBeNull()
    }
  })

  it('rejects a payload edited after signing', async () => {
    const token = await mint(validPayload)
    const [header, , signature] = token.split('.')
    const forged = encode({ ...validPayload, sub: 'did:privy:someone-else' })

    expect(await verify(`${header}.${forged}.${signature}`)).toBeNull()
  })

  it('rejects an account with no linked Solana wallet', async () => {
    const noWallet = { ...validPayload, linked_accounts: JSON.stringify([{ type: 'email' }]) }
    expect(await verify(await mint(noWallet))).toBeNull()
  })

  it('rejects malformed linked_accounts', async () => {
    expect(await verify(await mint({ ...validPayload, linked_accounts: 'not-json' }))).toBeNull()
    expect(await verify(await mint({ ...validPayload, linked_accounts: undefined }))).toBeNull()
  })

  it('rejects anything that is not a token at all', async () => {
    for (const token of ['', 'not.a.token', 'only-one-part', 'a.b.c.d']) {
      expect(await verify(token)).toBeNull()
    }
  })
})

describe('readIdentityToken', () => {
  const request = (headers: HeadersInit) => new Request('https://giftro.dev/api/profile/niraj', { headers })

  it('prefers the header a manual fetch sets', () => {
    const found = readIdentityToken(
      request({ 'privy-id-token': 'from-header', cookie: 'privy-id-token=from-cookie' }),
    )
    expect(found).toBe('from-header')
  })

  it('falls back to the cookie a logged-in browser carries', () => {
    expect(readIdentityToken(request({ cookie: 'other=1; privy-id-token=from-cookie' }))).toBe(
      'from-cookie',
    )
  })

  it('finds nothing when nothing is there', () => {
    expect(readIdentityToken(request({ cookie: 'other=1' }))).toBeNull()
    expect(readIdentityToken(request({}))).toBeNull()
  })
})
