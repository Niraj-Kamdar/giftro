/**
 * The mint surface's durable half against real D1: the conversion funnel,
 * admin-configurable tiers and the on-ramp setting.
 *
 * Each of these is a place where "it looked right in memory" is not enough:
 * the funnel's correctness is a UNIQUE index, and the tiers' is a stored JSON
 * blob read back by a different function than wrote it.
 */

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  handleAdminGetMintSettings,
  handleAdminUpdateMintSettings,
  handleGetMintQuote,
} from '../../src/lib/api/mint'
import { insertProfile } from '../../src/lib/db/profile'
import { funnelRates, readMintFunnel, recordMintEvent } from '../../src/lib/mint/events'
import { readMintSettings } from '../../src/lib/mint/settings'
import { SOL_USD_FEED_ID } from '../../src/lib/mint/price'
import type { MintServerConfig } from '../../src/lib/mint/config'
import { expectStatus, truncate } from '../helpers/api'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

const CONFIG: MintServerConfig = {
  cluster: 'devnet',
  rpcUrl: 'https://rpc.test/das',
  publicRpcUrl: 'https://api.devnet.solana.com',
  treasury: 'TREZ5vB9pXvqPhFYPD4T8xQ2fYyYbTLKZ8dqVJ3nMwR',
  collection: null,
  priceKeys: { pyth: 'test-pyth' },
}

/** `truncate` does not know about 0028's tables, and mint_event survives a profile delete. */
async function reset() {
  await db().batch([
    db().prepare('DELETE FROM mint_event'),
    db().prepare('DELETE FROM mint_setting'),
    db().prepare('DELETE FROM badge_correction'),
  ])
  await truncate(db())
}

beforeEach(reset)

/** A real profile id, because mint_event.profile_id is a foreign key. */
async function seedProfile(handle = 'niraj', owner: string | null = WALLET): Promise<string> {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2021-03-01' },
    owner,
  )
  if (!result.ok) throw new Error('seed failed')
  return result.profile.id
}

describe('conversion events', () => {
  it('dedupes the same stage for the same asset, and keeps stages distinct', async () => {
    const at = new Date('2026-12-14T09:00:00.000Z')
    expect(await recordMintEvent(db(), { stage: 'SIGNED', asset: 'asset-1' }, at)).toBe(true)
    expect(await recordMintEvent(db(), { stage: 'SIGNED', asset: 'asset-1' }, at)).toBe(false)
    expect(await recordMintEvent(db(), { stage: 'VERIFIED', asset: 'asset-1' }, at)).toBe(true)
  })

  it('keeps two failure reasons on one asset apart', async () => {
    const at = new Date('2026-12-14T09:00:00.000Z')
    expect(
      await recordMintEvent(db(), { stage: 'FAILURE', asset: 'a', reason: 'NOT_FOUND' }, at),
    ).toBe(true)
    expect(
      await recordMintEvent(db(), { stage: 'FAILURE', asset: 'a', reason: 'NOT_FOUND' }, at),
    ).toBe(false)
    expect(
      await recordMintEvent(db(), { stage: 'FAILURE', asset: 'a', reason: 'WRONG_OWNER' }, at),
    ).toBe(true)
  })

  it('dedupes a quote per profile per hour, so a re-quoting client is not demand', async () => {
    const profileId = await seedProfile()
    const first = new Date('2026-12-14T09:01:00.000Z')
    const sameHour = new Date('2026-12-14T09:59:00.000Z')
    const nextHour = new Date('2026-12-14T10:01:00.000Z')

    expect(await recordMintEvent(db(), { stage: 'QUOTE', profileId }, first)).toBe(true)
    expect(await recordMintEvent(db(), { stage: 'QUOTE', profileId }, sameHour)).toBe(false)
    expect(await recordMintEvent(db(), { stage: 'QUOTE', profileId }, nextHour)).toBe(true)
  })

  it('stores no wallet address, only the profile id', async () => {
    const profileId = await seedProfile()
    await recordMintEvent(db(), { stage: 'SIGNED', profileId, asset: 'asset-1' })
    const row = await db().prepare('SELECT * FROM mint_event').first<Record<string, unknown>>()
    expect(JSON.stringify(row)).not.toContain(WALLET)
    expect(row?.profile_id).toBe(profileId)
  })

  it('counts every stage and rates only where a denominator exists', async () => {
    const profileId = await seedProfile()
    const at = new Date('2026-12-14T09:00:00.000Z')
    await recordMintEvent(db(), { stage: 'QUOTE', profileId }, at)
    await recordMintEvent(db(), { stage: 'SIGNED', asset: 'a' }, at)
    await recordMintEvent(db(), { stage: 'SIGNED', asset: 'b' }, at)
    await recordMintEvent(db(), { stage: 'VERIFIED', asset: 'a' }, at)
    await recordMintEvent(db(), { stage: 'SUCCESS', asset: 'a' }, at)
    await recordMintEvent(db(), { stage: 'FAILURE', asset: 'b', reason: 'NOT_FOUND' }, at)

    const funnel = await readMintFunnel(db(), '2026-01-01T00:00:00.000Z')
    expect(funnel.stages).toEqual({ QUOTE: 1, SIGNED: 2, VERIFIED: 1, SUCCESS: 1, FAILURE: 1 })
    expect(funnel.failures).toEqual([{ reason: 'NOT_FOUND', count: 1 }])
    expect(funnelRates(funnel)).toEqual({
      signedFromQuote: 2,
      verifiedFromSigned: 0.5,
      successFromVerified: 1,
    })
  })

  it('reports a rate as null, not zero, before anything happened', async () => {
    const funnel = await readMintFunnel(db(), '2026-01-01T00:00:00.000Z')
    expect(funnelRates(funnel)).toEqual({
      signedFromQuote: null,
      verifiedFromSigned: null,
      successFromVerified: null,
    })
    expect(funnel.stages.SUCCESS).toBe(0)
  })
})

describe('mint settings', () => {
  it('falls back to the shipped tiers when nothing is stored', async () => {
    const settings = await readMintSettings(db())
    expect(settings.tiers.map((tier) => tier.cents)).toEqual([100, 500, 1000])
    expect(settings.onRamp).toBeNull()
  })

  it('round-trips admin-written tiers and an on-ramp', async () => {
    const put = await handleAdminUpdateMintSettings(
      db(),
      new Request('https://giftro.fun/api/admin/mint/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tiers: [{ cents: 250, blurb: 'a coffee' }, { cents: 2000 }],
          onRamp: { provider: 'moonpay', url: 'https://buy.example/sol' },
        }),
      }),
    )
    await expectStatus(put, 200)

    const settings = await readMintSettings(db())
    expect(settings.tiers).toEqual([
      { cents: 250, label: '$2.50', blurb: 'a coffee' },
      { cents: 2000, label: '$20', blurb: '' },
    ])
    expect(settings.onRamp).toEqual({ provider: 'moonpay', url: 'https://buy.example/sol' })
  })

  it('rejects an invalid tier list without writing half of it', async () => {
    const put = await handleAdminUpdateMintSettings(
      db(),
      new Request('https://giftro.fun/api/admin/mint/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        // Second entry is not ascending, so the whole list is refused.
        body: JSON.stringify({ tiers: [{ cents: 500 }, { cents: 100 }] }),
      }),
    )
    await expectStatus(put, 422)
    expect((await readMintSettings(db())).tiers.map((tier) => tier.cents)).toEqual([100, 500, 1000])
  })

  it('degrades a hand-edited row to the default instead of throwing', async () => {
    await db()
      .prepare('INSERT INTO mint_setting (key, value, updated_at) VALUES (?, ?, ?)')
      .bind('donation_tiers', '{not json', '2026-12-14T00:00:00.000Z')
      .run()
    expect((await readMintSettings(db())).tiers.map((tier) => tier.cents)).toEqual([100, 500, 1000])
  })

  it('serves the admin GET with the effective values and the defaults', async () => {
    const get = await handleAdminGetMintSettings(db())
    const body = await expectStatus<{ tiers: { cents: number }[]; onRamp: unknown }>(get, 200)
    expect(body.tiers.map((tier) => tier.cents)).toEqual([100, 500, 1000])
    expect(body.onRamp).toBeNull()
  })
})

describe('quote with configured settings', () => {
  const NOW_SECONDS = 1_800_000_000
  const now = () => NOW_SECONDS * 1000
  const hermes = (async () =>
    new Response(
      JSON.stringify({
        parsed: [
          {
            id: SOL_USD_FEED_ID,
            price: { price: '20000000000', expo: -8, publish_time: NOW_SECONDS },
          },
        ],
      }),
    )) as unknown as typeof fetch

  it('prices the configured tiers, exposes the on-ramp and records one quote', async () => {
    const profile = await insertProfile(
      db(),
      { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ', joinedOn: '2021-03-01' },
      WALLET,
    )
    if (!profile.ok) throw new Error('seed failed')

    const response = await handleGetMintQuote(CONFIG, hermes, now, {
      db: db(),
      profileId: profile.profile.id,
      settings: {
        tiers: [
          { cents: 250, label: '$2.50', blurb: 'a coffee' },
          { cents: 2000, label: '$20', blurb: '' },
        ],
        onRamp: { provider: 'moonpay', url: 'https://buy.example/sol' },
      },
    })
    const quote = await expectStatus<{
      tiers: { cents: number; lamports: number }[]
      onRamp: { provider: string } | null
    }>(response, 200)

    expect(quote.tiers.map((tier) => tier.cents)).toEqual([250, 2000])
    expect(quote.tiers[0].lamports).toBe(12_500_000)
    expect(quote.onRamp?.provider).toBe('moonpay')

    const row = await db()
      .prepare("SELECT stage, profile_id FROM mint_event WHERE stage = 'QUOTE'")
      .first<{ stage: string; profile_id: string }>()
    expect(row?.profile_id).toBe(profile.profile.id)

    // A second quote in the same hour is the same event.
    await handleGetMintQuote(CONFIG, hermes, now, { db: db(), profileId: profile.profile.id })
    const count = await db()
      .prepare("SELECT COUNT(*) AS n FROM mint_event WHERE stage = 'QUOTE'")
      .first<{ n: number }>()
    expect(count?.n).toBe(1)
  })
})
