// The sheet read is two SQL statements and one D1 round trip. This pins the
// "one" half: a fake D1 that records what was asked of it, so a future refactor
// back to `await findProfileByHandle(); await listQuestsByProfileId()` fails
// here rather than only showing up as a slower page.

import { describe, expect, it } from 'vitest'
import { findProfileWithQuestsByHandle } from '../../src/lib/db/profile'

type Recorded = { sql: string; args: unknown[] }

function fakeDb(profileRows: unknown[], questRows: unknown[]) {
  const prepared: Recorded[] = []
  const batched: string[][] = []
  let sequential = 0

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          prepared.push({ sql, args })
          return { sql, args } as unknown as D1PreparedStatement
        },
        // Anything that awaits one statement on its own is a second round trip.
        first: async () => {
          sequential += 1
          return null
        },
        all: async () => {
          sequential += 1
          return { results: [] }
        },
      }
    },
    async batch(statements: D1PreparedStatement[]) {
      batched.push(statements.map((statement) => (statement as unknown as Recorded).sql))
      return [
        { results: profileRows },
        { results: questRows },
      ] as unknown as D1Result[]
    },
  } as unknown as D1Database

  return { db, prepared, batched, sequential: () => sequential }
}

describe('findProfileWithQuestsByHandle', () => {
  it('reads profile and quests in one batch, never sequentially', async () => {
    const { db, prepared, batched, sequential } = fakeDb([], [])

    await findProfileWithQuestsByHandle(db, 'niraj')

    expect(batched).toHaveLength(1)
    expect(batched[0]).toHaveLength(2)
    expect(batched[0][0]).toContain('FROM profile')
    expect(batched[0][1]).toContain('FROM quest')
    expect(prepared).toHaveLength(2)
    expect(sequential()).toBe(0)
  })

  it('resolves the quests through the handle, so the statements are independent', async () => {
    const { db, prepared } = fakeDb([], [])

    await findProfileWithQuestsByHandle(db, 'niraj')

    expect(prepared[1].sql).toContain('(SELECT id FROM profile WHERE handle = ?)')
    expect(prepared[1].args).toEqual(['niraj'])
  })

  it('adds the publication filters only for publicOnly', async () => {
    const { db, prepared } = fakeDb([], [])

    await findProfileWithQuestsByHandle(db, 'niraj', { publicOnly: true, now: '2026-01-01T00:00:00.000Z' })

    expect(prepared[1].sql).toContain("draft = 0")
    expect(prepared[1].sql).toContain("visibility = 'PUBLIC'")
    expect(prepared[1].args).toEqual(['niraj', '2026-01-01T00:00:00.000Z'])
  })

  it('is null when the profile is missing, even if the batch answered', async () => {
    const { db } = fakeDb([], [])
    expect(await findProfileWithQuestsByHandle(db, 'nobody')).toBeNull()
  })
})
