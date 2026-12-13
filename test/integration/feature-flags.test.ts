// Feature flags against real D1: the 0024 table, the default-off policy, the
// cache, and the env override layered on top of a stored row.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { getFlag, getFlagValue, resetFlagCache } from '../../src/lib/flags'

const db = () => env.DB

const setFlag = (name: string, enabled: 0 | 1, description: string | null = null) =>
  db()
    .prepare('INSERT OR REPLACE INTO feature_flag (name, enabled, description, updated_at) VALUES (?, ?, ?, ?)')
    .bind(name, enabled, description, '2026-12-13T00:00:00.000Z')
    .run()

beforeEach(async () => {
  resetFlagCache()
  await db().prepare('DELETE FROM feature_flag').run()
})

describe('feature_flag table', () => {
  it('defaults a row to off and rejects a value that is not 0 or 1', async () => {
    await db()
      .prepare("INSERT INTO feature_flag (name, updated_at) VALUES ('sandbox', '2026-12-13')")
      .run()
    const row = await db()
      .prepare("SELECT enabled FROM feature_flag WHERE name = 'sandbox'")
      .first<{ enabled: number }>()
    expect(row!.enabled).toBe(0)

    await expect(
      db()
        .prepare("INSERT INTO feature_flag (name, enabled, updated_at) VALUES ('other', 2, '2026-12-13')")
        .run(),
    ).rejects.toThrow(/CHECK/i)
  })

  it('has one row per name', async () => {
    await setFlag('sandbox', 1)
    await expect(setFlag('sandbox', 0)).resolves.toBeDefined()
    const count = await db()
      .prepare("SELECT COUNT(*) AS total FROM feature_flag WHERE name = 'sandbox'")
      .first<{ total: number }>()
    expect(count!.total).toBe(1)
  })
})

describe('reading flags from D1', () => {
  it('is off without a row and on with one', async () => {
    expect(await getFlagValue(db(), 'sandbox')).toEqual({ enabled: false, source: 'default' })

    await setFlag('sandbox', 1)
    resetFlagCache()
    expect(await getFlagValue(db(), 'sandbox')).toEqual({ enabled: true, source: 'db' })
  })

  it('serves the cached value inside the window and the new one after it', async () => {
    await setFlag('sandbox', 1)
    const start = 1_000_000
    expect(await getFlag(db(), 'sandbox', {}, { now: start })).toBe(true)

    await setFlag('sandbox', 0)
    expect(await getFlag(db(), 'sandbox', {}, { now: start + 1 })).toBe(true)
    expect(await getFlag(db(), 'sandbox', {}, { now: start + 60_000 })).toBe(false)
  })

  it('lets FEATURE_FLAGS override the row without touching it', async () => {
    await setFlag('sandbox', 0)
    expect(await getFlag(db(), 'sandbox', { FEATURE_FLAGS: 'sandbox' })).toBe(true)

    await setFlag('sandbox', 1)
    resetFlagCache()
    expect(await getFlag(db(), 'sandbox', { FEATURE_FLAGS: '-sandbox' })).toBe(false)
  })

  it('ignores a row for an unregistered flag', async () => {
    await setFlag('not-in-the-registry', 1)
    expect(await getFlag(db(), 'sandbox')).toBe(false)
  })
})
