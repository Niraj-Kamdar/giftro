import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { PICK_RANDOM_HANDLE_SQL, pickRandomHandle } from '../../src/pages/random'
import { deleteProfileByHandle, insertProfile } from '../../src/lib/db/profile'
import { truncate } from '../helpers/api'

const db = () => env.DB

const seed = async (handle: string) => {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2021-03-01' },
    null,
    '2026-01-01T00:00:00.000Z',
  )
  if (!result.ok) throw new Error(`could not seed ${handle}: ${result.reason}`)
}

beforeEach(() => truncate(db()))

describe('pickRandomHandle', () => {
  it('returns nothing when no profile exists, which is the /new case', async () => {
    expect(await pickRandomHandle(db())).toBeNull()
  })

  it('returns the only handle when there is one profile', async () => {
    await seed('solo')
    expect(await pickRandomHandle(db())).toBe('solo')
  })

  it('only ever returns an existing handle, and does vary across draws', async () => {
    const handles = ['alpha', 'bravo', 'charlie', 'delta']
    for (const handle of handles) await seed(handle)

    const seen = new Set<string>()
    for (let i = 0; i < 100; i += 1) {
      const handle = await pickRandomHandle(db())
      expect(handle).not.toBeNull()
      expect(handles).toContain(handle)
      seen.add(handle!)
    }

    // With four rows the chance of 100 draws landing on one handle is
    // astronomically small; this is a regression guard against a constant.
    expect(seen.size).toBeGreaterThan(1)
  })

  it('survives the gaps that deletes leave in the rowid space', async () => {
    for (const handle of ['alpha', 'bravo', 'charlie']) await seed(handle)
    expect(await deleteProfileByHandle(db(), 'bravo')).toBe(true)

    for (let i = 0; i < 50; i += 1) {
      expect(['alpha', 'charlie']).toContain(await pickRandomHandle(db()))
    }
  })

  it('walks the rowid index instead of scanning the profile table', async () => {
    await seed('alpha')

    const { results } = await db()
      .prepare(`EXPLAIN QUERY PLAN ${PICK_RANDOM_HANDLE_SQL}`)
      .all<{ detail: string }>()
    const plan = results.map((row) => row.detail)

    expect(plan).toContainEqual(expect.stringContaining('SEARCH profile USING INTEGER PRIMARY KEY'))
    expect(plan.some((detail) => detail.startsWith('SCAN profile'))).toBe(false)
  })
})
