/**
 * F-101: SNS reverse lookup. The proxy is somebody else's service, so every
 * test here is about what happens when it is slow, wrong or down: the answer
 * must be null, and the page must fall back to the address it already had.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { clearSnsCache, resolveSnsName } from '../../src/lib/wallet/sns'

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

const stub =
  (payload: unknown, ok = true) =>
  (async () =>
    new Response(JSON.stringify(payload), { status: ok ? 200 : 500 })) as unknown as typeof fetch

beforeEach(() => clearSnsCache())

describe('resolveSnsName', () => {
  it('returns the primary domain with the .sol suffix', async () => {
    expect(
      await resolveSnsName(WALLET, stub({ s: 'ok', result: { reverse: 'niraj', stale: false } })),
    ).toBe('niraj.sol')
  })

  it('refuses a stale name, which the wallet no longer owns', async () => {
    expect(
      await resolveSnsName(WALLET, stub({ s: 'ok', result: { reverse: 'gone', stale: true } })),
    ).toBeNull()
  })

  it('is null when the wallet has no primary domain', async () => {
    expect(await resolveSnsName(WALLET, stub({ s: 'ok', result: null }))).toBeNull()
  })

  it('is null on a bad response, an error status or a thrown fetch', async () => {
    expect(await resolveSnsName(WALLET, stub({ nope: true }))).toBeNull()
    expect(await resolveSnsName(WALLET, stub({}, false))).toBeNull()
    const exploding = (async () => {
      throw new Error('dns')
    }) as unknown as typeof fetch
    expect(await resolveSnsName(WALLET, exploding)).toBeNull()
  })

  it('does not spend a request on a malformed wallet', async () => {
    let calls = 0
    const counting = (async () => {
      calls += 1
      return new Response('{}')
    }) as unknown as typeof fetch
    expect(await resolveSnsName('nope', counting)).toBeNull()
    expect(calls).toBe(0)
  })

  it('caches an answer, and does not cache a failure', async () => {
    let calls = 0
    const counting = (async () => {
      calls += 1
      return new Response(JSON.stringify({ s: 'ok', result: { reverse: 'niraj', stale: false } }))
    }) as unknown as typeof fetch

    const now = () => 1_000_000
    expect(await resolveSnsName(WALLET, counting, now)).toBe('niraj.sol')
    expect(await resolveSnsName(WALLET, counting, now)).toBe('niraj.sol')
    expect(calls).toBe(1)

    // Past the TTL it asks again.
    expect(await resolveSnsName(WALLET, counting, () => 1_000_000 + 11 * 60 * 1000)).toBe(
      'niraj.sol',
    )
    expect(calls).toBe(2)

    clearSnsCache()
    const failing = (async () => {
      calls += 1
      return new Response('{}', { status: 500 })
    }) as unknown as typeof fetch
    expect(await resolveSnsName(WALLET, failing, now)).toBeNull()
    expect(await resolveSnsName(WALLET, failing, now)).toBeNull()
    expect(calls).toBe(4)
  })
})
