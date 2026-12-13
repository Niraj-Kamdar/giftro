import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile, handlePatchProfile } from '../../src/lib/api/profile'
import { handleSearchProfiles } from '../../src/lib/api/search'
import { insertQuest, updateQuestById } from '../../src/lib/db/quest'
import { insertProfile } from '../../src/lib/db/profile'
import { listProfilesBySkill, listSkillCounts, listSkillsForProfile, replaceProfileSkills } from '../../src/lib/db/skills'
import { expectStatus, patch, post, truncate } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const seedProfile = async (handle: string, skills: string[] = []) => {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2021-03-01' },
    null,
    '2026-01-01T00:00:00.000Z',
  )
  if (!result.ok) throw new Error('seed failed')
  if (skills.length > 0) await replaceProfileSkills(db(), result.profile.id, skills)
  return result.profile
}

type SearchBody = { results: { handle: string }[]; total: number }

const search = async (params: Record<string, string>) => {
  const url = new URL('https://giftro.fun/api/search')
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return expectStatus<SearchBody>(await handleSearchProfiles(db(), new Request(url)), 200)
}

beforeEach(() => truncate(db()))

describe('profile_skill', () => {
  it('stores skills case-insensitively but keeps the first spelling', async () => {
    const profile = await seedProfile('niraj')
    await replaceProfileSkills(db(), profile.id, ['React', 'rust'])
    await replaceProfileSkills(db(), profile.id, ['React', 'REACT', 'Solana'])

    expect(await listSkillsForProfile(db(), profile.id)).toEqual(['React', 'Solana'])
  })

  it('replaces the whole set and bumps rev', async () => {
    const profile = await seedProfile('niraj', ['React', 'Rust'])
    expect(profile.rev).toBe(1)

    await replaceProfileSkills(db(), profile.id, ['Solana'])
    expect(await listSkillsForProfile(db(), profile.id)).toEqual(['Solana'])

    const row = await db()
      .prepare('SELECT rev FROM profile WHERE id = ?')
      .bind(profile.id)
      .first<{ rev: number }>()
    expect(row?.rev).toBe(3) // seed insert (1) + both skill writes
  })

  it('cascades with the profile', async () => {
    const profile = await seedProfile('niraj', ['React'])
    await db().prepare('DELETE FROM profile WHERE id = ?').bind(profile.id).run()

    const left = await db()
      .prepare('SELECT COUNT(*) AS n FROM profile_skill WHERE profile_id = ?')
      .bind(profile.id)
      .first<{ n: number }>()
    expect(left?.n).toBe(0)
  })

  it('counts and lists profiles by skill', async () => {
    await seedProfile('niraj', ['React', 'Solana'])
    await seedProfile('ploy', ['React'])

    const counts = await listSkillCounts(db())
    expect(counts.find((entry) => entry.skill === 'React')?.count).toBe(2)

    const page = await listProfilesBySkill(db(), 'react')
    expect(page.total).toBe(2)
    expect(page.profiles.map((hit) => hit.handle).sort()).toEqual(['niraj', 'ploy'])

    const paged = await listProfilesBySkill(db(), 'React', { page: 1, pageSize: 1 })
    expect(paged.profiles).toHaveLength(1)
    expect(paged.total).toBe(2)
  })
})

describe('search over skills', () => {
  it('finds a profile by a skill through the FTS index', async () => {
    await seedProfile('niraj', ['Rust', 'Anchor'])

    const body = await search({ q: 'rust' })
    expect(body.results.map((hit) => hit.handle)).toEqual(['niraj'])
  })

  it('filters by exact skill alongside the query', async () => {
    await seedProfile('niraj', ['React', 'Rust'])
    await seedProfile('ploy', ['React'])

    const body = await search({ q: 'react', skill: 'React' })
    expect(body.total).toBe(2)

    const rust = await search({ q: 'rust', skill: 'Rust' })
    expect(rust.results.map((hit) => hit.handle)).toEqual(['niraj'])
  })

  it('rejects a punctuation-only skill filter', async () => {
    const url = new URL('https://giftro.fun/api/search?q=x&skill=%23%23%23')
    const response = await handleSearchProfiles(db(), new Request(url))
    expect(response.status).toBe(422)
  })

  it('indexes quest tags as well as profile skills', async () => {
    const profile = await seedProfile('niraj')
    const quest = await insertQuest(
      db(),
      profile.id,
      { type: 'PROJECT', status: 'SHIPPED', title: 'GIFTRO', tags: ['Zero Knowledge'] },
    )
    expect(quest.tags).toEqual(['Zero Knowledge'])

    expect((await search({ q: 'zero' })).results.map((hit) => hit.handle)).toEqual(['niraj'])

    await updateQuestById(db(), quest.id, { tags: ['Compilers'] })
    expect((await search({ q: 'zero' })).results).toEqual([])
    expect((await search({ q: 'compilers' })).results.map((hit) => hit.handle)).toEqual(['niraj'])
  })
})

describe('the skills API', () => {
  it('creates a profile with skills and returns them', async () => {
    const response = await handleCreateProfile(
      db(),
      post(
        {
          handle: 'niraj',
          kind: 'USER',
          displayName: 'NIRAJ KAMDAR',
          joinedOn: '2021-03-01',
          skills: ['React', 'react', '  Solana  ', '###'],
        },
        await headersFor(WALLET),
      ),
      session.config,
    )

    const created = await expectStatus<{ id: string; skills: string[] }>(response, 201)
    expect(created.skills).toEqual(['React', 'Solana'])
    expect(await listSkillsForProfile(db(), created.id)).toEqual(['React', 'Solana'].sort())
  })

  it('patches skills without touching the profile columns', async () => {
    await seedProfile('niraj')
    const response = await handlePatchProfile(
      db(),
      'niraj',
      patch({ skills: ['Rust', 'Anchor'] }, await headersFor(WALLET)),
      session.config,
    )

    const updated = await expectStatus<{ handle: string; skills: string[] }>(response, 200)
    expect(updated.handle).toBe('niraj')
    expect(updated.skills).toEqual(['Rust', 'Anchor'])
  })

  it('clears skills with an empty array', async () => {
    const profile = await seedProfile('niraj', ['React'])
    const response = await handlePatchProfile(
      db(),
      'niraj',
      patch({ skills: [] }, await headersFor(WALLET)),
      session.config,
    )
    await expectStatus(response, 200)
    expect(await listSkillsForProfile(db(), profile.id)).toEqual([])
  })
})

describe('skill counts', () => {
  it('groups spellings that differ only in case', async () => {
    await seedProfile('niraj', ['React'])
    await seedProfile('ploy', ['react'])

    const counts = await listSkillCounts(db())
    const react = counts.filter((entry) => entry.skill.toLowerCase() === 'react')
    expect(react).toHaveLength(1)
    expect(react[0].count).toBe(2)
  })
})
