// F-053: the city/region directory. Grouping is on the normalized location,
// the label is a real stored spelling, and the profile filter is the same
// normalisation the grouping uses -- otherwise a group's count and its list
// could disagree.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { findLocationLabel, listLocationGroups } from '../../src/lib/db/places'
import { listProfilesByFilters } from '../../src/lib/db/search'
import { insertProfile } from '../../src/lib/db/profile'
import { truncate } from '../helpers/api'

const db = () => env.DB

const seed = async (handle: string, location: string | null) => {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2026-01-01', location },
    null,
    '2026-01-01T00:00:00.000Z',
  )
  if (!result.ok) throw new Error(result.reason)
}

beforeEach(() => truncate(db()))

describe('place directory (F-053)', () => {
  it('groups locations case-insensitively and skips blanks', async () => {
    await seed('a', 'Bangkok')
    await seed('b', 'bangkok ')
    await seed('c', 'Chiang Mai')
    await seed('d', null)
    await seed('e', '   ')

    const page = await listLocationGroups(db())

    expect(page.total).toBe(2)
    expect(page.places).toEqual([
      { key: 'bangkok', label: 'Bangkok', count: 2 },
      { key: 'chiang mai', label: 'Chiang Mai', count: 1 },
    ])
  })

  it('paginates and clamps past the end', async () => {
    await seed('a', 'Bangkok')
    await seed('b', 'Chiang Mai')
    await seed('c', 'Lisbon')

    const first = await listLocationGroups(db(), { page: 1, pageSize: 2 })
    expect(first.total).toBe(3)
    expect(first.places).toHaveLength(2)

    const second = await listLocationGroups(db(), { page: 2, pageSize: 2 })
    expect(second.places).toHaveLength(1)

    expect((await listLocationGroups(db(), { page: 9, pageSize: 2 })).places).toEqual([])
  })

  it('filters profiles by city with the same normalisation, and never unfiltered', async () => {
    await seed('a', 'Bangkok')
    await seed('b', 'bangkok ')
    await seed('c', 'Chiang Mai')

    const inBangkok = await listProfilesByFilters(db(), { location: '  BANGKOK ' })
    expect(inBangkok.total).toBe(2)
    expect(inBangkok.hits.map((hit) => hit.handle).sort()).toEqual(['a', 'b'])

    // No filter is not "everybody": the directory only ever narrows.
    expect(await listProfilesByFilters(db(), {})).toEqual({ hits: [], total: 0 })
  })

  it('resolves a group key back to a stored spelling', async () => {
    await seed('a', 'Bangkok')

    expect(await findLocationLabel(db(), ' BANGKOK ')).toBe('Bangkok')
    expect(await findLocationLabel(db(), 'nowhere')).toBeNull()
  })
})
