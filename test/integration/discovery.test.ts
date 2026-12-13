import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  deleteSavedSearch,
  findSimilarProfiles,
  insertSavedSearch,
  listNewProfiles,
  listRecentBadges,
  listSavedSearches,
  listTrendingProfiles,
  MAX_SAVED_SEARCHES,
  trendingScore,
  windowStart,
} from '../../src/lib/db/discovery'
import { insertProfile } from '../../src/lib/db/profile'
import { replaceProfileSkills } from '../../src/lib/db/skills'
import { truncate } from '../helpers/api'

const db = () => env.DB

const NOW = new Date('2026-06-15T12:00:00.000Z')
const SINCE = windowStart(NOW)

const seedProfile = async (
  handle: string,
  {
    kind = 'USER',
    createdAt = '2026-01-01T00:00:00.000Z',
    updatedAt,
    skills = [],
  }: {
    kind?: 'USER' | 'ORG'
    createdAt?: string
    updatedAt?: string
    skills?: string[]
  } = {},
) => {
  const result = await insertProfile(
    db(),
    { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2021-03-01' },
    null,
    createdAt,
  )
  if (!result.ok) throw new Error('seed failed')

  // insertProfile stamps updated_at = created_at; the ranking reads it, so a
  // test that cares about "recent" has to set it deliberately.
  if (updatedAt) {
    await db()
      .prepare('UPDATE profile SET updated_at = ? WHERE id = ?')
      .bind(updatedAt, result.profile.id)
      .run()
  }
  if (skills.length > 0) await replaceProfileSkills(db(), result.profile.id, skills)

  return result.profile
}

const seedQuest = (profileId: string, createdAt: string) =>
  db()
    .prepare(
      `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
       VALUES (?, ?, 'PROJECT', 'SHIPPED', 'THING', ?, ?)`,
    )
    .bind(crypto.randomUUID(), profileId, createdAt, createdAt)
    .run()

const seedTemplate = async (issuerId: string, name: string) => {
  const templateId = crypto.randomUUID()
  await db()
    .prepare(
      `INSERT INTO badge_template (id, issuer_profile_id, kind, name, created_at, updated_at)
       VALUES (?, ?, 'AWARD', ?, 'x', 'x')`,
    )
    .bind(templateId, issuerId, name)
    .run()
  return templateId
}

const seedBadge = async (
  templateId: string,
  issuerId: string,
  recipientId: string,
  { claimedAt, issuedAt = claimedAt }: { claimedAt: string; issuedAt?: string },
) => {
  await db()
    .prepare(
      `INSERT INTO badge (id, template_id, issuer_profile_id, recipient_profile_id,
                          status, issued_at, claimed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'CLAIMED', ?, ?, 'x', 'x')`,
    )
    .bind(crypto.randomUUID(), templateId, issuerId, recipientId, issuedAt, claimedAt)
    .run()
}

beforeEach(() => truncate(db()))

describe('findSimilarProfiles (F-042)', () => {
  it('ranks shared skills above a shared kind, and fills the rest with recent profiles', async () => {
    const me = await seedProfile('me', { skills: ['React', 'Rust'] })
    await seedProfile('two-skills', { skills: ['React', 'Rust'] })
    await seedProfile('one-skill', { skills: ['React'] })
    await seedProfile('stranger', { kind: 'ORG', updatedAt: '2026-05-01T00:00:00.000Z' })

    const similar = await findSimilarProfiles(db(), me.id, 6)
    // 2 shared skills * 3 + same kind. The stranger ranks on recency alone.
    expect(similar[0]).toMatchObject({ handle: 'two-skills', reason: 'skills', score: 7 })
    expect(similar[1]).toMatchObject({ handle: 'one-skill', reason: 'skills', score: 4 })

    // Everyone else has no overlap at all, so the fallback fills with recents.
    expect(similar.map((entry) => entry.handle)).toContain('stranger')
    expect(similar.find((entry) => entry.handle === 'stranger')?.reason).toBe('recent')
  })

  it('counts a shared badge when there is no shared skill', async () => {
    const me = await seedProfile('me')
    const peer = await seedProfile('peer')
    const org = await seedProfile('org', { kind: 'ORG' })
    const template = await seedTemplate(org.id, 'MEMBER')
    await seedBadge(template, org.id, me.id, { claimedAt: '2026-05-01T00:00:00.000Z' })
    await seedBadge(template, org.id, peer.id, { claimedAt: '2026-05-02T00:00:00.000Z' })

    const similar = await findSimilarProfiles(db(), me.id, 6)
    // One shared template * 2 + same kind.
    expect(similar[0]).toMatchObject({ handle: 'peer', reason: 'badges', score: 3 })
  })

  it('never includes the profile itself', async () => {
    const me = await seedProfile('me', { skills: ['React'] })
    expect((await findSimilarProfiles(db(), me.id, 6)).map((e) => e.handle)).not.toContain('me')
  })

  it('is empty when it is the only profile', async () => {
    const me = await seedProfile('me')
    expect(await findSimilarProfiles(db(), me.id, 6)).toEqual([])
  })
})

describe('trending and new this week (F-043)', () => {
  it('weights creation, quests, claims and issuance', () => {
    expect(trendingScore({ created: true, updated: true, quests: 0, claimedBadges: 0, issuedBadges: 0 })).toBe(3)
    expect(
      trendingScore({ created: false, updated: false, quests: 0, claimedBadges: 1, issuedBadges: 0 }),
    ).toBe(3)
    expect(
      trendingScore({ created: false, updated: false, quests: 0, claimedBadges: 2, issuedBadges: 0 }),
    ).toBe(6)
  })

  it('counts only activity inside the window', async () => {
    const fresh = await seedProfile('fresh', { createdAt: SINCE })
    const stale = await seedProfile('stale', {
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    })

    await seedQuest(fresh.id, '2026-06-14T00:00:00.000Z')
    await seedQuest(stale.id, '2026-01-03T00:00:00.000Z')

    const trending = await listTrendingProfiles(db(), SINCE, 8)
    const handles = trending.map((entry) => entry.handle)
    expect(handles).toContain('fresh')
    expect(handles).not.toContain('stale')
    expect(trending[0].handle).toBe('fresh')
  })

  it('ranks a claimed badge above a quest', async () => {
    const org = await seedProfile('org', { kind: 'ORG' })
    const questDoer = await seedProfile('quest-doer', { updatedAt: '2026-01-02T00:00:00.000Z' })
    const badged = await seedProfile('badged', { updatedAt: '2026-01-02T00:00:00.000Z' })

    await seedQuest(questDoer.id, '2026-06-14T00:00:00.000Z')
    const template = await seedTemplate(org.id, 'AWARD')
    await seedBadge(template, org.id, badged.id, { claimedAt: '2026-06-14T00:00:00.000Z' })

    const trending = await listTrendingProfiles(db(), SINCE, 8)
    expect(trending.map((entry) => entry.handle).indexOf('badged')).toBeLessThan(
      trending.map((entry) => entry.handle).indexOf('quest-doer'),
    )
  })

  it('lists only profiles created in the window, newest first', async () => {
    await seedProfile('old', { createdAt: '2026-01-01T00:00:00.000Z' })
    await seedProfile('new-a', { createdAt: '2026-06-14T00:00:00.000Z' })
    await seedProfile('new-b', { createdAt: '2026-06-15T00:00:00.000Z' })

    expect((await listNewProfiles(db(), SINCE)).map((entry) => entry.handle)).toEqual([
      'new-b',
      'new-a',
    ])
  })

  it("feeds the digest with badges claimed in the window", async () => {
    const org = await seedProfile('org', { kind: 'ORG' })
    const member = await seedProfile('member')
    const fresh = await seedTemplate(org.id, 'DEVCon ATTENDEE')
    const old = await seedTemplate(org.id, 'OLD')
    await seedBadge(fresh, org.id, member.id, { claimedAt: '2026-06-14T00:00:00.000Z' })
    await seedBadge(old, org.id, member.id, { claimedAt: '2026-01-01T00:00:00.000Z' })

    const feed = await listRecentBadges(db(), SINCE)
    expect(feed.map((entry) => entry.name)).toEqual(['DEVCon ATTENDEE'])
    expect(feed[0]).toMatchObject({ issuerHandle: 'org', recipientHandle: 'member' })
  })
})

describe('saved searches (F-045)', () => {
  it('lists newest first and deletes only for the owner', async () => {
    const mine = await seedProfile('mine')
    const other = await seedProfile('other')

    const first = await insertSavedSearch(
      db(),
      mine.id,
      { name: 'rust people', query: 'rust', kind: 'USER', sort: 'newest' },
      '2026-01-01T00:00:00.000Z',
    )
    const second = await insertSavedSearch(
      db(),
      mine.id,
      { name: 'orgs', query: 'solana', kind: 'ORG' },
      '2026-01-02T00:00:00.000Z',
    )
    expect(first.ok && second.ok).toBe(true)

    expect((await listSavedSearches(db(), mine.id)).map((saved) => saved.name)).toEqual([
      'orgs',
      'rust people',
    ])

    // Somebody else's id is a miss, not a delete.
    expect(await deleteSavedSearch(db(), other.id, (first as { saved: { id: string } }).saved.id)).toBe(false)
    expect(await listSavedSearches(db(), mine.id)).toHaveLength(2)

    expect(await deleteSavedSearch(db(), mine.id, (first as { saved: { id: string } }).saved.id)).toBe(true)
    expect((await listSavedSearches(db(), mine.id)).map((saved) => saved.name)).toEqual(['orgs'])
  })

  it('refuses a duplicate name for one profile, and allows it for another', async () => {
    const mine = await seedProfile('mine')
    const other = await seedProfile('other')

    await insertSavedSearch(db(), mine.id, { name: 'react', query: 'react' })
    expect(await insertSavedSearch(db(), mine.id, { name: 'react', query: 'rust' })).toEqual({
      ok: false,
      reason: 'NAME_TAKEN',
    })
    expect((await insertSavedSearch(db(), other.id, { name: 'react', query: 'react' })).ok).toBe(true)
  })

  it('caps how many one profile can keep', async () => {
    const mine = await seedProfile('mine')
    for (let i = 0; i < MAX_SAVED_SEARCHES; i += 1) {
      expect((await insertSavedSearch(db(), mine.id, { name: `search-${i}`, query: 'x' })).ok).toBe(true)
    }
    expect(await insertSavedSearch(db(), mine.id, { name: 'one-more', query: 'x' })).toEqual({
      ok: false,
      reason: 'TOO_MANY',
    })
  })

  it('cascades with the profile', async () => {
    const mine = await seedProfile('mine')
    await insertSavedSearch(db(), mine.id, { name: 'react', query: 'react' })

    await db().prepare('DELETE FROM profile WHERE id = ?').bind(mine.id).run()
    const left = await db()
      .prepare('SELECT COUNT(*) AS n FROM saved_search')
      .first<{ n: number }>()
    expect(left?.n).toBe(0)
  })
})
