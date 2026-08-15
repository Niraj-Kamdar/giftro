/**
 * The lazy-claim policy in isolation: every profile created through the API
 * already has an owner (see `profile-api.test.ts`), so this seeds an
 * ownerless row directly — the shape every pre-auth profile is in — to
 * exercise `requireProfileOwner`'s other branch.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { requireProfileOwner } from '../../src/lib/auth/ownership'
import { findProfileByHandle, insertProfile } from '../../src/lib/db/profile'
import { patch, truncate } from '../helpers/api'
import { authHeaders, createPrivyFixture } from '../helpers/privy'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

let privy: Awaited<ReturnType<typeof createPrivyFixture>>

beforeAll(async () => {
  privy = await createPrivyFixture()
})

beforeEach(() => truncate(db()))

const seedOwnerless = async () => {
  const result = await insertProfile(
    db(),
    { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ KAMDAR', joinedOn: '2021-03-01' },
    null,
  )
  if (!result.ok) throw new Error('seed failed')
  return result.profile
}

describe('requireProfileOwner — lazy claim', () => {
  it('claims an ownerless profile for the first authenticated wallet', async () => {
    const profile = await seedOwnerless()
    const request = patch({}, await authHeaders(await privy.walletToken(WALLET)))

    const result = await requireProfileOwner(db(), profile, request, privy.config)

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.profile.ownerId).toBe(WALLET)

    const stored = await findProfileByHandle(db(), 'niraj')
    expect(stored?.ownerId).toBe(WALLET)
  })

  it('lets the claiming wallet keep writing afterwards', async () => {
    const profile = await seedOwnerless()
    const first = patch({}, await authHeaders(await privy.walletToken(WALLET)))
    await requireProfileOwner(db(), profile, first, privy.config)

    const claimed = (await findProfileByHandle(db(), 'niraj'))!
    const second = patch({}, await authHeaders(await privy.walletToken(WALLET)))
    const result = await requireProfileOwner(db(), claimed, second, privy.config)

    expect(result.ok).toBe(true)
  })

  it('refuses a different wallet once another has claimed it', async () => {
    const profile = await seedOwnerless()
    const winner = patch({}, await authHeaders(await privy.walletToken(WALLET)))
    await requireProfileOwner(db(), profile, winner, privy.config)

    const claimed = (await findProfileByHandle(db(), 'niraj'))!
    const loser = patch({}, await authHeaders(await privy.walletToken(OTHER_WALLET)))
    const result = await requireProfileOwner(db(), claimed, loser, privy.config)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.response.status).toBe(403)
  })

  it('resolves a concurrent claim race to exactly one winner', async () => {
    const profile = await seedOwnerless()
    const a = patch({}, await authHeaders(await privy.walletToken(WALLET)))
    const b = patch({}, await authHeaders(await privy.walletToken(OTHER_WALLET)))

    // Both requests see the same pre-claim `profile` — the conditional UPDATE,
    // not request ordering, is what decides the winner.
    const [resultA, resultB] = await Promise.all([
      requireProfileOwner(db(), profile, a, privy.config),
      requireProfileOwner(db(), profile, b, privy.config),
    ])

    const outcomes = [resultA, resultB]
    const winners = outcomes.filter((result) => result.ok)
    const losers = outcomes.filter((result) => !result.ok)

    expect(winners).toHaveLength(1)
    expect(losers).toHaveLength(1)

    const stored = await findProfileByHandle(db(), 'niraj')
    expect([WALLET, OTHER_WALLET]).toContain(stored?.ownerId)
  })
})
