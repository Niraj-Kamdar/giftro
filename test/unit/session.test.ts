import { describe, expect, it } from 'vitest'
import {
  issueSession,
  revokeSession,
  revokeSessionsFor,
  verifyRequestSession,
  verifySession,
} from '../../src/lib/auth/session'
import { memoryKv } from '../helpers/kv'

const SECRET = 'test-secret'
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

const requestWith = (token: string) =>
  new Request('https://giftro.fun/api/auth/session', {
    headers: { cookie: `giftro-session=${encodeURIComponent(token)}` },
  })

describe('issueSession / verifySession', () => {
  it('round-trips a freshly issued token', async () => {
    const token = await issueSession(WALLET, SECRET)
    const result = await verifySession(token, SECRET)
    expect(result).toEqual({ address: WALLET })
  })

  it('rejects a token past its expiry', async () => {
    const now = Date.now()
    const token = await issueSession(WALLET, SECRET, now)
    // Just past the 30-day TTL baked into `issueSession`.
    const later = now + 31 * 24 * 60 * 60 * 1000
    expect(await verifySession(token, SECRET, later)).toBeNull()
  })

  it('rejects a token whose MAC was tampered with', async () => {
    const token = await issueSession(WALLET, SECRET)
    const [address, exp] = token.split('.')
    const tampered = `${address}.${exp}.not-the-real-mac`
    expect(await verifySession(tampered, SECRET)).toBeNull()
  })

  it('rejects a token whose address was swapped without re-signing', async () => {
    const token = await issueSession(WALLET, SECRET)
    const [, exp, mac] = token.split('.')
    const swapped = `SOMEONE-ELSE.${exp}.${mac}`
    expect(await verifySession(swapped, SECRET)).toBeNull()
  })

  it('rejects a token verified against the wrong secret', async () => {
    const token = await issueSession(WALLET, SECRET)
    expect(await verifySession(token, 'a-different-secret')).toBeNull()
  })

  it('rejects every token when the secret is empty — fails closed', async () => {
    const token = await issueSession(WALLET, SECRET)
    expect(await verifySession(token, '')).toBeNull()
  })

  it('rejects a malformed token', async () => {
    expect(await verifySession('not.enough.parts.here', SECRET)).toBeNull()
    expect(await verifySession('missing-parts', SECRET)).toBeNull()
  })
})

describe('revocation', () => {
  it('stops honouring one revoked token and leaves the others alone', async () => {
    const store = memoryKv()
    const config = { secret: SECRET, revocations: store }
    const revoked = await issueSession(WALLET, SECRET)
    const untouched = await issueSession(OTHER_WALLET, SECRET)

    await revokeSession(config, revoked)

    expect(await verifyRequestSession(requestWith(revoked), config)).toBeNull()
    expect(await verifyRequestSession(requestWith(untouched), config)).toEqual({
      address: OTHER_WALLET,
    })
    // The token itself is still valid; only the request path knows about the list.
    expect(await verifySession(revoked, SECRET)).toEqual({ address: WALLET })
  })

  it('stores a fingerprint, never the bearer token, and expires with it', async () => {
    const store = memoryKv()
    const config = { secret: SECRET, revocations: store }
    const token = await issueSession(WALLET, SECRET)

    await revokeSession(config, token)

    expect(store.puts).toHaveLength(1)
    expect(store.puts[0].key).not.toContain(token)
    expect(store.puts[0].ttl).toBe(60 * 60 * 24 * 30)
  })

  it('cuts off every session issued before a wallet-wide revoke, but not later ones', async () => {
    const store = memoryKv()
    const config = { secret: SECRET, revocations: store }
    const now = Date.now()

    const old = await issueSession(WALLET, SECRET, now)
    await revokeSessionsFor(config, WALLET, now)

    expect(await verifyRequestSession(requestWith(old), config)).toBeNull()

    // One second later is a new session, not a banned wallet.
    const fresh = await issueSession(WALLET, SECRET, now + 1000)
    expect(await verifyRequestSession(requestWith(fresh), config)).toEqual({ address: WALLET })
  })

  it('fails open when the store is down, keeping MAC and expiry as the gate', async () => {
    const broken = {
      get: async () => {
        throw new Error('KV down')
      },
      put: async () => {
        throw new Error('KV down')
      },
    }
    const config = { secret: SECRET, revocations: broken }
    const token = await issueSession(WALLET, SECRET)

    expect(await verifyRequestSession(requestWith(token), config)).toEqual({ address: WALLET })
  })

  it('is a no-op without a store, so callers with no KV still work', async () => {
    const token = await issueSession(WALLET, SECRET)
    const config = { secret: SECRET }

    await revokeSession(config, token)
    await revokeSessionsFor(config, WALLET)

    expect(await verifyRequestSession(requestWith(token), config)).toEqual({ address: WALLET })
  })
})
