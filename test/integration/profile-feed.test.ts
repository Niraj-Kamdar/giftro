// The profile feed's D1 read: claimed rows only, newest updated first, and a
// hard limit so one request is one page.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { listProfileFeedItems } from '../../src/lib/feed/profiles'

const db = () => env.DB

let sequence = 0
const insert = async (
  handle: string,
  updatedAt: string,
  { ownerId = 'wallet-' + handle, kind = 'USER' as 'USER' | 'ORG' } = {},
) => {
  sequence += 1
  await db()
    .prepare(
      `INSERT INTO profile (id, handle, kind, display_name, title, bio, joined_on, owner_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'BUILDER', ?, '2026-01-01', ?, '2026-01-01', ?)`,
    )
    .bind(`p-${sequence}`, handle, kind, handle.toUpperCase(), `Bio ${handle}`, ownerId, updatedAt)
    .run()
}

beforeEach(async () => {
  await db().prepare('DELETE FROM profile').run()
})

describe('listProfileFeedItems', () => {
  it('returns claimed profiles, newest updated first', async () => {
    await insert('old', '2026-01-01T00:00:00.000Z')
    await insert('new', '2026-12-13T00:00:00.000Z')
    await insert('middle', '2026-06-01T00:00:00.000Z')

    const items = await listProfileFeedItems(db())

    expect(items.map((item) => item.handle)).toEqual(['new', 'middle', 'old'])
    expect(items[0]).toMatchObject({
      handle: 'new',
      displayName: 'NEW',
      title: 'BUILDER',
      bio: 'Bio new',
      kind: 'USER',
      updatedAt: '2026-12-13T00:00:00.000Z',
    })
  })

  it('leaves out an ownerless draft', async () => {
    await insert('claimed', '2026-12-13T00:00:00.000Z')
    await db()
      .prepare(
        `INSERT INTO profile (id, handle, kind, display_name, joined_on, created_at, updated_at)
         VALUES ('draft', 'draft-org', 'ORG', 'DRAFT', '2026-01-01', '2026-01-01', '2026-12-13T00:00:00.000Z')`,
      )
      .run()

    const items = await listProfileFeedItems(db())
    expect(items.map((item) => item.handle)).toEqual(['claimed'])
  })

  it('breaks updated_at ties by handle so the order is stable', async () => {
    const at = '2026-12-13T00:00:00.000Z'
    await insert('zulu', at)
    await insert('alpha', at)

    const items = await listProfileFeedItems(db())
    expect(items.map((item) => item.handle)).toEqual(['alpha', 'zulu'])
  })

  it('honours the limit and maps ORG', async () => {
    await insert('one', '2026-12-13T00:00:00.000Z')
    await insert('two', '2026-12-12T00:00:00.000Z', { kind: 'ORG' })
    await insert('three', '2026-12-11T00:00:00.000Z')

    const items = await listProfileFeedItems(db(), 2)
    expect(items).toHaveLength(2)
    expect(items[0].kind).toBe('USER')
    expect(items[1].kind).toBe('ORG')
  })
})
