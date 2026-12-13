// Migration 0022 through the API: the identity extras, sections, and the quest
// depth fields actually round-trip; the public listing actually excludes what
// it says it excludes; and a reorder actually persists.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleCreateProfile,
  handleGetProfile,
  handlePatchProfile,
} from '../../src/lib/api/profile'
import {
  handleCreateQuest,
  handleGetQuest,
  handleListQuests,
  handlePatchQuest,
} from '../../src/lib/api/quest'
import type { Profile } from '../../src/lib/db/profile'
import type { Quest } from '../../src/lib/db/quest'
import { expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const get = (headers?: HeadersInit) =>
  new Request('https://giftro.fun/api', { method: 'GET', headers })

beforeEach(async () => {
  await truncate(db())
  await handleCreateProfile(
    db(),
    post(
      { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ KAMDAR', joinedOn: '2021-03-01' },
      await headersFor(WALLET),
    ),
    session.config,
  )
})

describe('PATCH /api/profile/:handle depth fields', () => {
  it('stores the identity extras and the sections, and bumps rev once', async () => {
    const before = await expectStatus<Profile>(await handleGetProfile(db(), 'niraj'), 200)

    const sections = [
      {
        title: 'NOW',
        body: 'Building.',
        links: [{ label: 'SITE', url: 'https://example.com' }],
        mediaUrl: null,
      },
    ]

    const response = await handlePatchProfile(
      db(),
      'niraj',
      patch(
        {
          pronouns: 'they/them',
          location: 'Bengaluru, IN',
          timezone: 'Asia/Kolkata',
          availability: 'OPEN_TO_COLLAB',
          sections,
        },
        await headersFor(WALLET),
      ),
      session.config,
    )
    const updated = await expectStatus<Profile>(response, 200)

    expect(updated).toMatchObject({
      pronouns: 'they/them',
      location: 'Bengaluru, IN',
      timezone: 'Asia/Kolkata',
      availability: 'OPEN_TO_COLLAB',
      sections,
      rev: before.rev + 1,
    })

    // Read back through a fresh SELECT, not the RETURNING row.
    const refetched = await expectStatus<Profile>(await handleGetProfile(db(), 'niraj'), 200)
    expect(refetched.sections).toEqual(sections)
    expect(refetched.availability).toBe('OPEN_TO_COLLAB')
  })

  it('clears with null', async () => {
    await handlePatchProfile(
      db(),
      'niraj',
      patch({ pronouns: 'she/her', sections: [{ title: 'X' }] }, await headersFor(WALLET)),
      session.config,
    )
    const cleared = await expectStatus<Profile>(
      await handlePatchProfile(
        db(),
        'niraj',
        patch({ pronouns: null, sections: null }, await headersFor(WALLET)),
        session.config,
      ),
      200,
    )
    expect(cleared.pronouns).toBeNull()
    expect(cleared.sections).toBeNull()
  })

  it('rejects a bad timezone and a bad section URL', async () => {
    const tz = await expectStatus<ApiErrorBody>(
      await handlePatchProfile(
        db(),
        'niraj',
        patch({ timezone: 'Mars/Olympus' }, await headersFor(WALLET)),
        session.config,
      ),
      422,
    )
    expect(tz.error.fields).toEqual([{ field: 'timezone', reason: 'INVALID_TIMEZONE' }])

    const url = await expectStatus<ApiErrorBody>(
      await handlePatchProfile(
        db(),
        'niraj',
        patch(
          { sections: [{ title: 'X', links: [{ label: 'X', url: 'javascript:alert(1)' }] }] },
          await headersFor(WALLET),
        ),
        session.config,
      ),
      422,
    )
    expect(url.error.fields).toEqual([
      { field: 'sections[0].links[0].url', reason: 'UNSUPPORTED_SCHEME' },
    ])
  })

  it('still refuses a wallet that does not own the profile', async () => {
    const response = await handlePatchProfile(
      db(),
      'niraj',
      patch({ pronouns: 'x' }, await headersFor(OTHER_WALLET)),
      session.config,
    )
    expect(response.status).toBe(403)
  })
})

describe('quest publication through the API', () => {
  const addQuest = async (body: Record<string, unknown>) =>
    expectStatus<Quest>(
      await handleCreateQuest(
        db(),
        'niraj',
        post({ type: 'PROJECT', status: 'SHIPPED', title: 'Q', ...body }, await headersFor(WALLET)),
        session.config,
      ),
      201,
    )

  it('round-trips visibility, draft, schedule, media and details', async () => {
    const created = await addQuest({
      visibility: 'UNLISTED',
      draft: true,
      publishAt: '2027-01-01T00:00:00Z',
      media: { repo: 'https://github.com/Niraj-Kamdar/giftro' },
      details: 'The long story.',
    })

    expect(created).toMatchObject({
      visibility: 'UNLISTED',
      draft: true,
      publishAt: '2027-01-01T00:00:00.000Z',
      media: { imageUrl: null, linkUrl: null, repo: 'https://github.com/Niraj-Kamdar/giftro' },
      details: 'The long story.',
    })
  })

  it('keeps drafts, unlisted and future quests out of the public list', async () => {
    const visible = await addQuest({ title: 'VISIBLE' })
    await addQuest({ title: 'DRAFT', draft: true })
    await addQuest({ title: 'UNLISTED', visibility: 'UNLISTED' })
    await addQuest({ title: 'LATER', publishAt: '2027-01-01T00:00:00Z' })

    const list = await expectStatus<Quest[]>(await handleListQuests(db(), 'niraj'), 200)
    expect(list.map((quest) => quest.id)).toEqual([visible.id])
  })

  it('shows a scheduled quest once its time has passed', async () => {
    await addQuest({ title: 'PAST', publishAt: '2020-01-01T00:00:00Z' })
    const list = await expectStatus<Quest[]>(await handleListQuests(db(), 'niraj'), 200)
    expect(list.map((quest) => quest.title)).toEqual(['PAST'])
  })

  it('404s a hidden quest for the world and the non-owner, serves it to the owner', async () => {
    const hidden = await addQuest({ title: 'DRAFT', draft: true })

    expect((await handleGetQuest(db(), hidden.id)).status).toBe(404)
    expect(
      (
        await handleGetQuest(db(), hidden.id, get(await headersFor(OTHER_WALLET)), session.config)
      ).status,
    ).toBe(404)

    const owned = await expectStatus<Quest>(
      await handleGetQuest(db(), hidden.id, get(await headersFor(WALLET)), session.config),
      200,
    )
    expect(owned.id).toBe(hidden.id)
  })

  it('serves a public quest to anyone', async () => {
    const open = await addQuest({ title: 'OPEN' })
    expect((await handleGetQuest(db(), open.id)).status).toBe(200)
  })

  it('persists a reorder as sort values the list reads back', async () => {
    const a = await addQuest({ title: 'A' })
    const b = await addQuest({ title: 'B' })
    const c = await addQuest({ title: 'C' })

    // C, A, B.
    for (const [quest, position] of [
      [c, 0],
      [a, 1],
      [b, 2],
    ] as const) {
      await handlePatchQuest(
        db(),
        quest.id,
        patch({ sort: position }, await headersFor(WALLET)),
        session.config,
      )
    }

    const list = await expectStatus<Quest[]>(await handleListQuests(db(), 'niraj'), 200)
    expect(list.map((quest) => quest.title)).toEqual(['C', 'A', 'B'])
  })
})
