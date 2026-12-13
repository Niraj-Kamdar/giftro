/**
 * Feature flags (F-123): the default-off policy, the env override grammar and
 * the per-isolate cache window, against a stub D1.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import {
  FEATURE_FLAGS,
  FLAG_CACHE_TTL_MS,
  getFlag,
  getFlagValue,
  getFlags,
  isFeatureFlag,
  parseFlagOverrides,
  resetFlagCache,
} from '../../src/lib/flags'

/** The one D1 method flags.ts uses, with a mutable row set. */
function stubDb(rows: { name: string; enabled: number }[]) {
  const state = { rows, fail: false, reads: 0 }
  const db = {
    prepare() {
      return {
        async all() {
          state.reads += 1
          if (state.fail) throw new Error('D1 unavailable')
          return { results: state.rows }
        },
      }
    },
  } as unknown as D1Database
  return { db, state }
}

beforeEach(() => {
  resetFlagCache()
})

describe('parseFlagOverrides', () => {
  it('is empty when the variable is unset or blank', () => {
    expect(parseFlagOverrides(undefined).size).toBe(0)
    expect(parseFlagOverrides(null).size).toBe(0)
    expect(parseFlagOverrides('   ').size).toBe(0)
  })

  it('turns a bare name on', () => {
    expect(parseFlagOverrides('sandbox')).toEqual(new Map([['sandbox', true]]))
  })

  it('accepts explicit on/off spellings, comma- or space-separated', () => {
    expect(parseFlagOverrides('sandbox=on, webhooks = false')).toEqual(
      new Map([
        ['sandbox', true],
        ['webhooks', false],
      ]),
    )
    expect(parseFlagOverrides('a=1 b=0 c=yes d=no e=true f=off')).toEqual(
      new Map([
        ['a', true],
        ['b', false],
        ['c', true],
        ['d', false],
        ['e', true],
        ['f', false],
      ]),
    )
  })

  it('supports the -name negation and lets the later token win', () => {
    expect(parseFlagOverrides('-sandbox, sandbox')).toEqual(new Map([['sandbox', true]]))
    expect(parseFlagOverrides('sandbox, -sandbox')).toEqual(new Map([['sandbox', false]]))
  })

  it('ignores an unreadable value rather than guessing', () => {
    expect(parseFlagOverrides('sandbox=maybe')).toEqual(new Map())
  })

  it('normalises names', () => {
    expect(parseFlagOverrides(' SanDBox ')).toEqual(new Map([['sandbox', true]]))
  })
})

describe('the registry', () => {
  it('recognises its own names and nothing else', () => {
    for (const name of FEATURE_FLAGS) expect(isFeatureFlag(name)).toBe(true)
    expect(isFeatureFlag('not-a-flag')).toBe(false)
  })
})

describe('getFlag', () => {
  it('is off when there is no row', async () => {
    const { db } = stubDb([])
    expect(await getFlag(db, 'sandbox')).toBe(false)
    expect(await getFlagValue(db, 'sandbox')).toEqual({ enabled: false, source: 'default' })
  })

  it('reads a row, on or off', async () => {
    const on = stubDb([{ name: 'sandbox', enabled: 1 }])
    expect(await getFlagValue(on.db, 'sandbox')).toEqual({ enabled: true, source: 'db' })

    resetFlagCache()
    const off = stubDb([{ name: 'sandbox', enabled: 0 }])
    expect(await getFlagValue(off.db, 'sandbox')).toEqual({ enabled: false, source: 'db' })
  })

  it('ignores a row for a name this build does not know', async () => {
    const { db } = stubDb([{ name: 'future-flag', enabled: 1 }])
    expect(await getFlag(db, 'sandbox')).toBe(false)
  })

  it('treats a malformed enabled value as off', async () => {
    const { db } = stubDb([{ name: 'sandbox', enabled: 2 }])
    expect(await getFlag(db, 'sandbox')).toBe(false)
  })

  it('lets the env override win in both directions', async () => {
    const { db } = stubDb([{ name: 'sandbox', enabled: 0 }, { name: 'webhooks', enabled: 1 }])
    expect(await getFlagValue(db, 'sandbox', { FEATURE_FLAGS: 'sandbox' })).toEqual({
      enabled: true,
      source: 'env',
    })
    expect(await getFlagValue(db, 'webhooks', { FEATURE_FLAGS: 'webhooks=false' })).toEqual({
      enabled: false,
      source: 'env',
    })
  })

  it('caches the table read for the TTL, then re-reads', async () => {
    const { db, state } = stubDb([{ name: 'sandbox', enabled: 1 }])
    const start = 1_000_000

    expect(await getFlag(db, 'sandbox', {}, { now: start })).toBe(true)
    expect(state.reads).toBe(1)

    // The row changes, but the window has not expired.
    state.rows = [{ name: 'sandbox', enabled: 0 }]
    expect(await getFlag(db, 'sandbox', {}, { now: start + FLAG_CACHE_TTL_MS - 1 })).toBe(true)
    expect(state.reads).toBe(1)

    expect(await getFlag(db, 'sandbox', {}, { now: start + FLAG_CACHE_TTL_MS })).toBe(false)
    expect(state.reads).toBe(2)
  })

  it('shares one table read across every flag', async () => {
    const { db, state } = stubDb([{ name: 'sandbox', enabled: 1 }])
    const flags = await getFlags(db, {}, { now: 0 })
    expect(flags.sandbox).toBe(true)
    for (const name of FEATURE_FLAGS) expect(flags).toHaveProperty(name)
    expect(state.reads).toBe(1)
  })

  it('fails closed on a database error, and retries afterwards', async () => {
    const { db, state } = stubDb([{ name: 'sandbox', enabled: 1 }])
    state.fail = true
    expect(await getFlag(db, 'sandbox')).toBe(false)

    // The failure is not cached: the next read can still see the row.
    state.fail = false
    expect(await getFlag(db, 'sandbox')).toBe(true)
  })

  it('resetFlagCache forces the next read to hit D1 again', async () => {
    const { db, state } = stubDb([{ name: 'sandbox', enabled: 1 }])
    await getFlag(db, 'sandbox')
    resetFlagCache()
    await getFlag(db, 'sandbox')
    expect(state.reads).toBe(2)
  })
})
