import { describe, expect, it } from 'vitest'
import { issueSession, verifySession } from '../../src/lib/auth/session'

const SECRET = 'test-secret'
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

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
