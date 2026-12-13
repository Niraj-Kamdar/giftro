// The Aura ledger sum against real D1: one profile or all of them, signed,
// and absent rather than zero for a profile that has no movements.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { ledgerAuraByProfile } from '../../src/lib/db/auraLedger'
import { insertProfile, type Profile } from '../../src/lib/db/profile'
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

/** One ledger movement, with the running balance the CHECK requires. */
const addLedger = async (profileId: string, delta: number): Promise<void> => {
  const before =
    (await db()
      .prepare('SELECT COALESCE(SUM(delta), 0) AS aura FROM aura_ledger WHERE profile_id = ?')
      .bind(profileId)
      .first<{ aura: number }>())?.aura ?? 0

  await db()
    .prepare(
      `INSERT INTO aura_ledger
         (profile_id, cycle_id, kind, delta, aura_before, aura_after, detail, created_at)
       VALUES (?, NULL, 'VOUCH_TARGET', ?, ?, ?, NULL, '2026-01-01T00:00:00.000Z')`,
    )
    .bind(profileId, delta, before, before + delta)
    .run()
}

beforeEach(() => truncate(db()))

describe('ledgerAuraByProfile', () => {
  it('sums one profile or every profile, and may be negative', async () => {
    const alpha = await seed('alpha')
    const beta = await seed('beta')
    await addLedger(alpha.id, 120)
    await addLedger(alpha.id, -30)
    await addLedger(beta.id, 40)

    const all = await ledgerAuraByProfile(db())
    expect(all.get(alpha.id)).toBe(90)
    expect(all.get(beta.id)).toBe(40)

    const one = await ledgerAuraByProfile(db(), alpha.id)
    expect([...one.keys()]).toEqual([alpha.id])
    expect(one.get(alpha.id)).toBe(90)
  })

  it('has no entry for a profile with no ledger rows', async () => {
    const alpha = await seed('alpha')

    expect((await ledgerAuraByProfile(db(), alpha.id)).get(alpha.id)).toBeUndefined()
  })
})
