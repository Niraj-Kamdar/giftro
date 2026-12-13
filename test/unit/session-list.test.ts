/**
 * F-023's auth-layer half: the session registry and the user-agent summary.
 * The HTTP endpoints are covered in `test/integration/account-lifecycle-api.test.ts`.
 */

import { describe, expect, it } from 'vitest'
import {
  forgetSession,
  issueSession,
  listSessions,
  recordSession,
  revokeOtherSessions,
  summarizeUserAgent,
  touchSession,
  verifyRequestSession,
  type SessionConfig,
} from '../../src/lib/auth/session'
import { memoryKv } from '../helpers/kv'

const SECRET = 'test-secret'
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

const configWith = (kv = memoryKv()): SessionConfig => ({
  secret: SECRET,
  revocations: kv,
  sessions: kv,
})

const requestWith = (token: string) =>
  new Request('https://giftro.fun/api/auth/session', {
    headers: { cookie: `giftro-session=${encodeURIComponent(token)}` },
  })

describe('summarizeUserAgent', () => {
  it('names one browser and one platform, not the raw string', () => {
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
      ),
    ).toBe('Chrome on macOS')
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1',
      ),
    ).toBe('Safari on iOS')
    expect(
      summarizeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/121.0'),
    ).toBe('Firefox on Windows')
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 Edg/120.0',
      ),
    ).toBe('Edge on Android')
  })

  it('degrades to something honest for an unknown or missing agent', () => {
    expect(summarizeUserAgent('curl/8.0')).toBe('Browser')
    expect(summarizeUserAgent(null)).toBeNull()
    expect(summarizeUserAgent('')).toBeNull()
  })
})

describe('session registry', () => {
  it('records a fingerprint, never the bearer token, with the session TTL', async () => {
    const kv = memoryKv()
    const config = configWith(kv)
    const token = await issueSession(WALLET, SECRET)

    await recordSession(config, token, 'Mozilla/5.0 (Macintosh) Chrome/120')

    expect(kv.puts).toHaveLength(1)
    expect(kv.puts[0].key).not.toContain(token)
    expect(kv.puts[0].value).not.toContain(token)
    expect(kv.puts[0].ttl).toBe(60 * 60 * 24 * 30)
  })

  it('lists this browser as current and keeps the newest first', async () => {
    const config = configWith()
    const older = await issueSession(WALLET, SECRET, Date.now() - 60_000)
    const newer = await issueSession(WALLET, SECRET)

    await recordSession(config, older, 'Mozilla/5.0 (Windows NT 10.0) Firefox/121.0')
    await recordSession(config, newer, 'Mozilla/5.0 (Macintosh) Chrome/120.0')

    const listed = await listSessions(config, newer)
    expect(listed.map((entry) => entry.userAgent)).toEqual(['Chrome on macOS', 'Firefox on Windows'])
    expect(listed.map((entry) => entry.current)).toEqual([true, false])
  })

  it('hides a token revoked one-by-one', async () => {
    const kv = memoryKv()
    const config = configWith(kv)
    // Distinct `now`: expiry has one-second granularity, so same-second tokens
    // are literally the same token.
    const revoked = await issueSession(WALLET, SECRET, Date.now() - 2000)
    const live = await issueSession(WALLET, SECRET)

    await recordSession(config, revoked, 'Mozilla/5.0 (Windows NT 10.0) Firefox/121.0')
    await recordSession(config, live, 'Mozilla/5.0 (Macintosh) Chrome/120.0')

    const { revokeSession } = await import('../../src/lib/auth/session')
    await revokeSession(config, revoked)

    expect((await listSessions(config, live)).map((entry) => entry.userAgent)).toEqual([
      'Chrome on macOS',
    ])
  })

  it('throttles last-seen writes', async () => {
    const kv = memoryKv()
    const config = configWith(kv)
    const token = await issueSession(WALLET, SECRET)
    const now = Date.now()

    await recordSession(config, token, 'UA', now)
    const putsAfterRecord = kv.puts.length

    await touchSession(config, token, now + 60_000)
    expect(kv.puts).toHaveLength(putsAfterRecord)

    await touchSession(config, token, now + 10 * 60_000)
    expect(kv.puts.length).toBe(putsAfterRecord + 1)
  })

  it('revokes every other token and returns a working replacement', async () => {
    const config = configWith()
    const now = Date.now()
    const current = await issueSession(WALLET, SECRET, now)
    const other = await issueSession(WALLET, SECRET, now - 1000)
    await recordSession(config, current, 'here', now)
    await recordSession(config, other, 'there', now)

    const fresh = await revokeOtherSessions(config, current, 'here', now)
    expect(fresh).not.toBeNull()

    expect(await verifyRequestSession(requestWith(current), config)).toBeNull()
    expect(await verifyRequestSession(requestWith(other), config)).toBeNull()
    expect(await verifyRequestSession(requestWith(fresh!), config)).toEqual({ address: WALLET })

    const listed = await listSessions(config, fresh!)
    expect(listed).toHaveLength(1)
    expect(listed[0].current).toBe(true)
  })

  it('drops one entry on forget without touching the others', async () => {
    const config = configWith()
    const one = await issueSession(WALLET, SECRET, Date.now() - 2000)
    const two = await issueSession(WALLET, SECRET)
    await recordSession(config, one, 'Chrome/120')
    await recordSession(config, two, 'Firefox/121')

    await forgetSession(config, one)

    expect((await listSessions(config, two)).map((entry) => entry.userAgent)).toEqual(['Firefox'])
  })

  it('treats a corrupt index as empty rather than failing the session', async () => {
    const kv = memoryKv()
    const config = configWith(kv)
    const token = await issueSession(WALLET, SECRET)
    await kv.put(`auth-sessions:${WALLET}`, 'not json')

    expect(await listSessions(config, token)).toEqual([])
    expect(await verifyRequestSession(requestWith(token), config)).toEqual({ address: WALLET })
  })

  it('is a no-op without a store', async () => {
    const config: SessionConfig = { secret: SECRET }
    const token = await issueSession(WALLET, SECRET)

    await recordSession(config, token, 'UA')
    expect(await listSessions(config, token)).toEqual([])
    expect(await revokeOtherSessions(config, token)).not.toBeNull()
  })
})
