import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'

const db = () => env.DB

/** Fails the test if the statement is accepted; returns the D1 error message. */
async function rejects(sql: string): Promise<string> {
  try {
    await db().prepare(sql).run()
  } catch (e) {
    return String((e as Error).message)
  }
  throw new Error(`expected the database to reject:\n  ${sql}`)
}

const profile = (id: string, handle: string, kind: 'USER' | 'ORG') =>
  db()
    .prepare(
      `INSERT INTO profile (id, handle, kind, display_name, joined_on, created_at, updated_at)
       VALUES (?, ?, ?, ?, '2026-01-01', '2026-01-01', '2026-01-01')`,
    )
    .bind(id, handle, kind, handle.toUpperCase())
    .run()

const quest = (id: string, profileId: string, pinned = 0, sort = 0) =>
  db()
    .prepare(
      `INSERT INTO quest (id, profile_id, type, status, title, pinned, sort, created_at, updated_at)
       VALUES (?, ?, 'PROJECT', 'SHIPPED', 'GIFTRO', ?, ?, 'x', 'x')`,
    )
    .bind(id, profileId, pinned, sort)
    .run()

beforeEach(async () => {
  // Children first — migrations are applied once per file, not per test.
  await db().batch([db().prepare('DELETE FROM quest'), db().prepare('DELETE FROM profile')])
  await profile('u1', 'niraj', 'USER')
  await profile('o1', 'superteam-th', 'ORG')
})

describe('handle namespace', () => {
  it('is shared across USER and ORG', async () => {
    const err = await rejects(
      `INSERT INTO profile (id, handle, kind, display_name, joined_on, created_at, updated_at)
       VALUES ('o2', 'niraj', 'ORG', 'IMPOSTOR', '2026-01-01', '2026-01-01', '2026-01-01')`,
    )
    expect(err).toMatch(/UNIQUE/i)
  })

  // Pins where the responsibility lives: SQLite will happily store both, so
  // folding is the API's job, not the schema's.
  it('does NOT case-fold — the API must normalise before insert', async () => {
    await expect(profile('u2', 'NIRAJ', 'USER')).resolves.toBeDefined()
  })

  it('rejects an unknown profile kind', async () => {
    const err = await rejects(
      `INSERT INTO profile (id, handle, kind, display_name, joined_on, created_at, updated_at)
       VALUES ('x1', 'ghost', 'BOT', 'GHOST', '2026-01-01', '2026-01-01', '2026-01-01')`,
    )
    expect(err).toMatch(/CHECK/i)
  })
})

describe('quest', () => {
  it('rejects an unknown type or status', async () => {
    expect(
      await rejects(
        `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
         VALUES ('q1', 'u1', 'PODCAST', 'SHIPPED', 'X', 'x', 'x')`,
      ),
    ).toMatch(/CHECK/i)

    expect(
      await rejects(
        `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
         VALUES ('q2', 'u1', 'PROJECT', 'ABANDONED', 'X', 'x', 'x')`,
      ),
    ).toMatch(/CHECK/i)
  })

  it('no longer accepts LIVE, which migration 0002 folded into SHIPPED', async () => {
    // The rebuild in 0002 is the only thing standing between a stored LIVE and
    // a status the sheet has no colour for, so it is worth asserting the
    // constraint actually came through the table swap.
    const err = await rejects(
      `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
       VALUES ('q4', 'u1', 'PROJECT', 'LIVE', 'X', 'x', 'x')`,
    )
    expect(err).toMatch(/CHECK/i)
  })

  it('keeps pinned boolean', async () => {
    const err = await rejects(
      `INSERT INTO quest (id, profile_id, type, status, title, pinned, created_at, updated_at)
       VALUES ('q3', 'u1', 'PROJECT', 'SHIPPED', 'X', 2, 'x', 'x')`,
    )
    expect(err).toMatch(/CHECK/i)
  })

  it('orders pinned quests first, then by sort', async () => {
    await quest('q1', 'u1', 0, 0)
    await quest('q2', 'u1', 1, 5)
    await quest('q3', 'u1', 1, 1)

    const { results } = await db()
      .prepare(
        `SELECT id FROM quest WHERE profile_id = 'u1' ORDER BY pinned DESC, sort`,
      )
      .all<{ id: string }>()

    expect(results.map((r) => r.id)).toEqual(['q3', 'q2', 'q1'])
  })

  it('is deleted with its profile', async () => {
    await quest('q1', 'u1')
    await db().prepare(`DELETE FROM profile WHERE id = 'u1'`).run()

    const left = await db().prepare(`SELECT COUNT(*) AS n FROM quest`).first<{ n: number }>()
    expect(left?.n).toBe(0)
  })

  it('does not leak across profiles', async () => {
    await quest('q1', 'u1')
    await quest('q2', 'o1')
    await db().prepare(`DELETE FROM profile WHERE id = 'u1'`).run()

    const left = await db().prepare(`SELECT id FROM quest`).all<{ id: string }>()
    expect(left.results.map((r) => r.id)).toEqual(['q2'])
  })
})
