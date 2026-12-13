import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { insertProfile } from '../../src/lib/db/profile'
import {
  clearStatsCache,
  getProfileStats,
  getSignupsByDay,
  STATS_CACHE_TTL_MS,
} from '../../src/lib/db/stats'
import { truncate } from '../helpers/api'

const db = () => env.DB

const seed = async (handle: string, kind: 'USER' | 'ORG' = 'USER', now?: string) => {
  const result = await insertProfile(
    db(),
    { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2021-03-01' },
    null,
    now,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}: ${result.reason}`)
}

beforeEach(async () => {
  await truncate(db())
  clearStatsCache(db())
})

describe('admin stats cache', () => {
  it('serves the profile counts from cache inside the TTL, then re-reads', async () => {
    const t0 = 1_000_000
    await seed('alpha')

    expect(await getProfileStats(db(), t0)).toMatchObject({ total: 1 })

    await seed('bravo', 'ORG')

    // Still inside the window: the second signup is not visible yet.
    expect(await getProfileStats(db(), t0 + STATS_CACHE_TTL_MS - 1)).toEqual({
      total: 1,
      byKind: { USER: 1, ORG: 0 },
      mintedCount: 0,
    })

    // At the boundary the entry is stale and the aggregate runs again.
    expect(await getProfileStats(db(), t0 + STATS_CACHE_TTL_MS)).toEqual({
      total: 2,
      byKind: { USER: 1, ORG: 1 },
      mintedCount: 0,
    })
  })

  it('caches each signups window separately', async () => {
    const t0 = Date.parse('2026-06-15T12:00:00.000Z')
    await seed('alpha', 'USER', '2026-06-14T00:00:00.000Z')

    expect(await getSignupsByDay(db(), 30, t0)).toEqual([{ day: '2026-06-14', count: 1 }])

    await seed('bravo', 'USER', '2026-06-15T00:00:00.000Z')

    expect(await getSignupsByDay(db(), 30, t0 + STATS_CACHE_TTL_MS - 1)).toEqual([
      { day: '2026-06-14', count: 1 },
    ])
    expect(await getSignupsByDay(db(), 1, t0)).toEqual([{ day: '2026-06-15', count: 1 }])
    expect(await getSignupsByDay(db(), 30, t0 + STATS_CACHE_TTL_MS)).toEqual([
      { day: '2026-06-14', count: 1 },
      { day: '2026-06-15', count: 1 },
    ])
  })
})
