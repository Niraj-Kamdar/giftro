/**
 * The admin gate, exercised against real signatures.
 *
 * A gate is only worth having if the ways past it are known to be closed, so
 * these mint genuine RS256 tokens with a throwaway key pair and then try each
 * of the forgeries an attacker would actually reach for.
 */

import { beforeAll, describe, expect, it } from 'vitest'
import { readAccessToken, verifyAccessJwt } from '../../src/lib/auth/access'

const TEAM = 'giftro.cloudflareaccess.com'
const AUD = 'a1b2c3d4e5f6'
const KID = 'test-key'
const NOW = 1_800_000_000

const CONFIG = { teamDomain: TEAM, aud: AUD }

const ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const
const KEY_PARAMS = {
  ...ALGORITHM,
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
}

let keys: CryptoKeyPair
let other: CryptoKeyPair
let jwks: (kid?: string) => Promise<{ keys: JsonWebKey[] }>

function encode(value: unknown): string {
  const json = JSON.stringify(value)
  return btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function mint(
  payload: Record<string, unknown>,
  options: { header?: Record<string, unknown>; key?: CryptoKey } = {},
): Promise<string> {
  const header = { alg: 'RS256', kid: KID, typ: 'JWT', ...options.header }
  const body = `${encode(header)}.${encode(payload)}`

  const signature = await crypto.subtle.sign(
    ALGORITHM.name,
    options.key ?? keys.privateKey,
    new TextEncoder().encode(body),
  )
  const bytes = String.fromCharCode(...new Uint8Array(signature))

  return `${body}.${btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
}

const validPayload = {
  aud: [AUD],
  iss: `https://${TEAM}`,
  sub: 'user-1',
  email: 'nirajkamdar027@gmail.com',
  exp: NOW + 3600,
  nbf: NOW - 10,
  iat: NOW - 10,
}

beforeAll(async () => {
  keys = (await crypto.subtle.generateKey(KEY_PARAMS, true, ['sign', 'verify'])) as CryptoKeyPair
  other = (await crypto.subtle.generateKey(KEY_PARAMS, true, ['sign', 'verify'])) as CryptoKeyPair

  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey)
  jwks = async (kid = KID) => ({ keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] })
})

const verify = (token: string) => verifyAccessJwt(token, CONFIG, () => jwks(), NOW)

describe('verifyAccessJwt', () => {
  it('accepts a token this team signed for this application', async () => {
    const identity = await verify(await mint(validPayload))
    expect(identity).toEqual({ email: 'nirajkamdar027@gmail.com', subject: 'user-1' })
  })

  it('accepts a single-string audience, which is how Access writes it', async () => {
    expect(await verify(await mint({ ...validPayload, aud: AUD }))).not.toBeNull()
  })

  // The forgery that matters: the same team signs every one of its Access
  // applications, so without the audience check a token for any other app —
  // including one anybody is allowed into — would open the admin queue.
  it('rejects a token minted for a different application', async () => {
    expect(await verify(await mint({ ...validPayload, aud: ['some-other-app'] }))).toBeNull()
  })

  it('rejects a token signed by another key', async () => {
    expect(await verify(await mint(validPayload, { key: other.privateKey }))).toBeNull()
  })

  it('rejects a token whose kid names no published key', async () => {
    expect(await verify(await mint(validPayload, { header: { kid: 'not-ours' } }))).toBeNull()
  })

  it('rejects a token from another team', async () => {
    expect(await verify(await mint({ ...validPayload, iss: 'https://evil.example' }))).toBeNull()
  })

  it('rejects an expired token, and one not yet valid', async () => {
    expect(await verify(await mint({ ...validPayload, exp: NOW - 3600 }))).toBeNull()
    expect(await verify(await mint({ ...validPayload, nbf: NOW + 3600 }))).toBeNull()
  })

  // `alg` is pinned rather than read, so neither of the classic downgrades gets
  // as far as the signature check.
  it('rejects an algorithm the token chose for itself', async () => {
    const token = await mint(validPayload)
    const [, payload, signature] = token.split('.')

    for (const alg of ['none', 'HS256']) {
      const header = encode({ alg, kid: KID, typ: 'JWT' })
      expect(await verify(`${header}.${payload}.${signature}`)).toBeNull()
    }
  })

  it('rejects a payload edited after signing', async () => {
    const token = await mint(validPayload)
    const [header, , signature] = token.split('.')
    const forged = encode({ ...validPayload, sub: 'someone-else' })

    expect(await verify(`${header}.${forged}.${signature}`)).toBeNull()
  })

  it('rejects anything that is not a token at all', async () => {
    for (const token of ['', 'not.a.token', 'only-one-part', 'a.b.c.d']) {
      expect(await verify(token)).toBeNull()
    }
  })
})

describe('readAccessToken', () => {
  const request = (headers: HeadersInit) => new Request('https://giftro.dev/admin', { headers })

  it('prefers the header Access stamps on a proxied request', () => {
    const found = readAccessToken(
      request({ 'Cf-Access-Jwt-Assertion': 'from-header', cookie: 'CF_Authorization=from-cookie' }),
    )
    expect(found).toBe('from-header')
  })

  it('falls back to the cookie a logged-in browser carries', () => {
    expect(readAccessToken(request({ cookie: 'other=1; CF_Authorization=from-cookie' }))).toBe(
      'from-cookie',
    )
  })

  it('finds nothing when nothing is there', () => {
    expect(readAccessToken(request({ cookie: 'other=1' }))).toBeNull()
    expect(readAccessToken(request({}))).toBeNull()
  })
})
