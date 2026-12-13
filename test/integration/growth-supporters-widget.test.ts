/**
 * F-109 and F-111 against real D1: the supporter wall reads only minted
 * profiles and carries no money, and the widget's numbers come from the same
 * Aura derivation the sheet uses.
 */

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { insertProfile, type Profile } from '../../src/lib/db/profile'
import { countSupporters, listSupporters } from '../../src/lib/growth/supporters'
import { loadWidgetInput } from '../../src/lib/growth/widgetData'
import { truncate } from '../helpers/api'

const db = () => env.DB

const seed = async (handle: string): Promise<Profile> => {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
    null,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}`)
  return result.profile
}

const mint = (profileId: string, cents: number) =>
  db()
    .prepare(
      `UPDATE profile
          SET mint_asset = ?, mint_signature = 'sig', minted_at = '2026-12-01T00:00:00.000Z',
              donation_lamports = 1000, donation_cents = ?
        WHERE id = ?`,
    )
    .bind(`asset-${profileId}`, cents, profileId)
    .run()

const quest = (profileId: string) =>
  db()
    .prepare(
      `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
       VALUES (?, ?, 'PROJECT', 'SHIPPED', 'seed', '2026-01-01', '2026-01-01')`,
    )
    .bind(crypto.randomUUID(), profileId)
    .run()

beforeEach(() => truncate(db()))

describe('F-109 supporter wall', () => {
  it('lists minted profiles only, with no money fields', async () => {
    const minter = await seed('minter')
    await seed('free-profile')
    await mint(minter.id, 500)

    const supporters = await listSupporters(db())
    expect(supporters).toHaveLength(1)
    expect(supporters[0]).toMatchObject({
      handle: 'minter',
      displayName: 'MINTER',
      mintedAt: '2026-12-01T00:00:00.000Z',
    })
    expect(Object.keys(supporters[0]).sort()).toEqual([
      'displayName',
      'handle',
      'mintedAt',
      'seed',
      'title',
    ])
    expect(await countSupporters(db())).toBe(1)
  })
})

describe('F-111 widget data', () => {
  it('derives the level from the same Aura sources as the sheet', async () => {
    const profile = await seed('widget-person')
    // Two shipped projects are 1000 Aura: level 2 by the sheet's own table.
    await quest(profile.id)
    await quest(profile.id)

    const widget = await loadWidgetInput(db(), 'Widget-Person', 'https://giftro.fun')
    expect(widget).toMatchObject({
      handle: 'widget-person',
      displayName: 'WIDGET-PERSON',
      level: 2,
      badges: 0,
      origin: 'https://giftro.fun',
    })
  })

  it('is null for an unclaimed handle', async () => {
    expect(await loadWidgetInput(db(), 'nobody', 'https://giftro.fun')).toBeNull()
  })
})
