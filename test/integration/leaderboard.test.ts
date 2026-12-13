// The leaderboard against real D1: minted-only filtering, ordering by the
// same derived Aura the sheet shows, competition ranks, pagination and the
// per-source split.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { listLeaderboardPage } from '../../src/lib/db/leaderboard'
import { insertProfile, recordProfileMint, type Profile } from '../../src/lib/db/profile'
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

let assets = 0

const mint = async (profile: Profile): Promise<void> => {
  assets += 1
  const result = await recordProfileMint(db(), profile.id, {
    asset: `Asset${assets}`,
    signature: `sig${assets}`,
    donationLamports: 0,
    donationCents: 0,
  })
  if (!result.ok) throw new Error(`could not mint ${profile.handle}: ${result.reason}`)
}

/** A shipped quest is 500 (PROJECT) or 300 (CONTENT) Aura, by the sheet's table. */
const addQuest = async (
  profileId: string,
  type: 'PROJECT' | 'CONTENT',
  times = 1,
): Promise<void> => {
  for (let i = 0; i < times; i += 1) {
    await db()
      .prepare(
        `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
         VALUES (?, ?, ?, 'SHIPPED', 'seed', '2026-01-01', '2026-01-01')`,
      )
      .bind(crypto.randomUUID(), profileId, type)
      .run()
  }
}

/** A verified GitHub row with 10 followers and 5 repos = 100 base Aura. */
const linkGitHub = async (profileId: string): Promise<void> => {
  await db()
    .prepare(
      `INSERT INTO linked_account
         (profile_id, provider, username, verified, score, signals, linked_at)
       VALUES (?, 'GITHUB', ?, 1, 0, ?, '2026-01-01')`,
    )
    .bind(
      profileId,
      `gh-${profileId.slice(0, 8)}`,
      JSON.stringify({
        login: 'seed',
        accountCreatedAt: null,
        followers: 10,
        following: 0,
        publicRepos: 5,
        stars: 0,
        bio: null,
      }),
    )
    .run()
}

const issueBadge = async (
  issuer: Profile,
  recipient: Profile,
  kind: 'AWARD' | 'MEMBERSHIP' | 'ATTENDANCE' = 'AWARD',
): Promise<void> => {
  const templateId = crypto.randomUUID()
  await db()
    .prepare(
      `INSERT INTO badge_template (id, issuer_profile_id, kind, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, '2026-01-01', '2026-01-01')`,
    )
    .bind(templateId, issuer.id, kind, `T ${templateId}`)
    .run()
  await db()
    .prepare(
      `INSERT INTO badge
         (id, template_id, issuer_profile_id, recipient_profile_id, status,
          issued_at, claimed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'CLAIMED', '2026-01-01', '2026-01-01', '2026-01-01', '2026-01-01')`,
    )
    .bind(crypto.randomUUID(), templateId, issuer.id, recipient.id)
    .run()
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

beforeEach(async () => {
  assets = 0
  await truncate(db())
})

describe('listLeaderboardPage', () => {
  it('is empty, not broken, when nothing has been minted', async () => {
    const board = await listLeaderboardPage(db())

    expect(board.entries).toEqual([])
    expect(board).toMatchObject({ total: 0, page: 1, totalPages: 1, hasPrev: false, hasNext: false })
  })

  it('ranks minted profiles only, however much Aura an unminted one has', async () => {
    const alpha = await seed('alpha')
    await mint(alpha)

    const free = await seed('free-dev')
    await addQuest(free.id, 'PROJECT', 4) // 2,000 Aura, but no mint

    const gamma = await seed('gamma')
    await mint(gamma)
    await addQuest(gamma.id, 'PROJECT', 1) // 500

    const board = await listLeaderboardPage(db())

    expect(board.entries.map((entry) => entry.handle)).toEqual(['gamma', 'alpha'])
    expect(board.total).toBe(2)
    expect(board.entries.map((entry) => entry.aura)).toEqual([500, 0])
  })

  it('orders by derived Aura and gives equal Aura the same rank', async () => {
    const alpha = await seed('alpha')
    await mint(alpha)
    await addQuest(alpha.id, 'PROJECT', 2) // 1,000

    const beta = await seed('beta')
    await mint(beta)
    await addQuest(beta.id, 'PROJECT', 1) // 500

    const gamma = await seed('gamma')
    await mint(gamma)
    await addQuest(gamma.id, 'PROJECT', 1) // 500

    const board = await listLeaderboardPage(db())

    expect(board.entries.map((entry) => entry.handle)).toEqual(['alpha', 'beta', 'gamma'])
    expect(board.entries.map((entry) => entry.rank)).toEqual([1, 2, 2])
    expect(board.entries.map((entry) => entry.level)).toEqual([2, 1, 1])
  })

  it('counts the vouch ledger in the Aura it ranks by', async () => {
    const alpha = await seed('alpha')
    await mint(alpha)
    const beta = await seed('beta')
    await mint(beta)
    await addQuest(beta.id, 'PROJECT', 1) // 500

    await addLedger(alpha.id, 800) // 0 + 800 beats beta's 500

    const board = await listLeaderboardPage(db())

    expect(board.entries.map((entry) => entry.handle)).toEqual(['alpha', 'beta'])
    expect(board.entries[0].aura).toBe(800)
  })

  it('splits a total into base, quests, badges and vouches', async () => {
    const issuer = await seed('org-one')
    const alpha = await seed('alpha')
    await mint(alpha)
    await addQuest(alpha.id, 'PROJECT', 1) // 500
    await linkGitHub(alpha.id) // 100
    await issueBadge(issuer, alpha) // AWARD = 500
    await addLedger(alpha.id, 30)

    const [entry] = (await listLeaderboardPage(db())).entries

    expect(entry.aura).toBe(1130)
    expect(entry.level).toBe(2)
    expect(entry.sources).toEqual({ base: 100, quests: 500, badges: 500, vouches: 30 })
  })

  it('paginates over the whole ranking without renumbering it', async () => {
    for (const [handle, projects] of [
      ['alpha', 3],
      ['beta', 2],
      ['gamma', 1],
    ] as const) {
      const profile = await seed(handle)
      await mint(profile)
      await addQuest(profile.id, 'PROJECT', projects)
    }

    const first = await listLeaderboardPage(db(), { page: 1, pageSize: 2 })
    expect(first.entries.map((entry) => [entry.handle, entry.rank])).toEqual([
      ['alpha', 1],
      ['beta', 2],
    ])
    expect(first).toMatchObject({ total: 3, totalPages: 2, hasPrev: false, hasNext: true })

    const second = await listLeaderboardPage(db(), { page: 2, pageSize: 2 })
    expect(second.entries.map((entry) => [entry.handle, entry.rank])).toEqual([['gamma', 3]])
    expect(second).toMatchObject({ page: 2, hasPrev: true, hasNext: false })
  })

  it('clamps a page past the end to the last real one', async () => {
    const alpha = await seed('alpha')
    await mint(alpha)

    const board = await listLeaderboardPage(db(), { page: 99, pageSize: 1 })

    expect(board.page).toBe(1)
    expect(board.entries.map((entry) => entry.handle)).toEqual(['alpha'])
  })
})
