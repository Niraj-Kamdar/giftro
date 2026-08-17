import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile, handleGetProfile } from '../../src/lib/api/profile'
import {
  handleCreateQuest,
  handleDeleteQuest,
  handleGetQuest,
  handleListQuests,
  handlePatchQuest,
} from '../../src/lib/api/quest'
import type { Profile } from '../../src/lib/db/profile'
import type { Quest } from '../../src/lib/db/quest'
import { del, expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const GIFTRO = { type: 'PROJECT', status: 'SHIPPED', title: 'GIFTRO' }

const NIRAJ_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const addQuest = async (handle: string, body: unknown = GIFTRO, wallet = NIRAJ_WALLET) =>
  handleCreateQuest(db(), handle, post(body, await headersFor(wallet)), session.config)

const patchQuest = async (id: string, body: unknown, wallet = NIRAJ_WALLET) =>
  handlePatchQuest(db(), id, patch(body, await headersFor(wallet)), session.config)

const deleteQuest = async (id: string, wallet = NIRAJ_WALLET) =>
  handleDeleteQuest(db(), id, del(await headersFor(wallet)), session.config)

const rev = async (handle: string) =>
  (await expectStatus<Profile>(await handleGetProfile(db(), handle), 200)).rev

beforeEach(async () => {
  await truncate(db())
  await handleCreateProfile(
    db(),
    post(
      { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ KAMDAR', joinedOn: '2021-03-01' },
      await headersFor(NIRAJ_WALLET),
    ),
    session.config,
  )
  await handleCreateProfile(
    db(),
    post(
      { handle: 'superteam-th', kind: 'ORG', displayName: 'SUPERTEAM TH', joinedOn: '2025-02-01' },
      await headersFor(ORG_WALLET),
    ),
    session.config,
  )
})

describe('POST /api/profile/:handle/quests', () => {
  it('creates a quest under the resolved profile', async () => {
    const response = await addQuest('NIRAJ')
    const quest = await expectStatus<Quest>(response, 201)

    expect(response.headers.get('location')).toBe(`/api/quest/${quest.id}`)
    expect(quest).toMatchObject({
      type: 'PROJECT',
      status: 'SHIPPED',
      title: 'GIFTRO',
      stack: [],
      pinned: false,
      sort: 0,
    })
  })

  it('404s before validating when the profile does not exist', async () => {
    expect((await addQuest('ghost')).status).toBe(404)
  })

  it('rejects a wallet that does not own the profile', async () => {
    const response = await addQuest('niraj', GIFTRO, ORG_WALLET)
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('reports rejected fields', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await addQuest('niraj', { type: 'PODCAST', status: 'SHIPPED', title: 'X' }),
      422,
    )
    expect(body.error.fields).toEqual([{ field: 'type', reason: 'NOT_ALLOWED' }])
  })

  it('appends each new quest to the end of the list', async () => {
    const first = await expectStatus<Quest>(await addQuest('niraj'), 201)
    const second = await expectStatus<Quest>(
      await addQuest('niraj', { ...GIFTRO, title: 'POLYWRAP SDK' }),
      201,
    )

    expect(first.sort).toBe(0)
    expect(second.sort).toBe(1)
  })

  it('honours an explicit sort', async () => {
    const quest = await expectStatus<Quest>(await addQuest('niraj', { ...GIFTRO, sort: 7 }), 201)
    expect(quest.sort).toBe(7)
  })
})

// A quest is part of what the sheet renders, so a cache keyed on the profile's
// rev must move when a quest does. These are the tests that keep that true.
describe('profile rev', () => {
  it('moves on quest create, update and delete', async () => {
    expect(await rev('niraj')).toBe(1)

    const quest = await expectStatus<Quest>(await addQuest('niraj'), 201)
    expect(await rev('niraj')).toBe(2)

    await patchQuest(quest.id, { status: 'SHIPPED' })
    expect(await rev('niraj')).toBe(3)

    await deleteQuest(quest.id)
    expect(await rev('niraj')).toBe(4)
  })

  it('moves only for the owning profile', async () => {
    await addQuest('niraj')
    expect(await rev('superteam-th')).toBe(1)
  })

  it('stays put when a quest write hits nothing', async () => {
    await patchQuest('missing-id', { title: 'X' })
    await deleteQuest('missing-id')
    expect(await rev('niraj')).toBe(1)
  })

  it('stays put for an empty quest patch', async () => {
    const quest = await expectStatus<Quest>(await addQuest('niraj'), 201)
    await patchQuest(quest.id, {})
    expect(await rev('niraj')).toBe(2)
  })
})

describe('GET /api/profile/:handle/quests', () => {
  it('returns pinned quests first, then by sort', async () => {
    await addQuest('niraj', { ...GIFTRO, title: 'THIRD', sort: 2 })
    await addQuest('niraj', { ...GIFTRO, title: 'FIRST', pinned: true, sort: 9 })
    await addQuest('niraj', { ...GIFTRO, title: 'SECOND', sort: 0 })

    const quests = await expectStatus<Quest[]>(await handleListQuests(db(), 'niraj'), 200)
    expect(quests.map((q) => q.title)).toEqual(['FIRST', 'SECOND', 'THIRD'])
  })

  it('does not leak quests between profiles', async () => {
    await addQuest('niraj', { ...GIFTRO, title: 'MINE' })
    await addQuest('superteam-th', { ...GIFTRO, title: 'THEIRS' }, ORG_WALLET)

    const quests = await expectStatus<Quest[]>(await handleListQuests(db(), 'niraj'), 200)
    expect(quests.map((q) => q.title)).toEqual(['MINE'])
  })

  it('404s for an unknown profile rather than returning an empty list', async () => {
    expect((await handleListQuests(db(), 'ghost')).status).toBe(404)
  })

  it('returns an empty list for a profile with no quests', async () => {
    expect(await expectStatus<Quest[]>(await handleListQuests(db(), 'niraj'), 200)).toEqual([])
  })
})

describe('PATCH /api/quest/:id', () => {
  it('updates only the supplied fields', async () => {
    const quest = await expectStatus<Quest>(
      await addQuest('niraj', { ...GIFTRO, stack: ['React', 'Canvas'] }),
      201,
    )

    const updated = await expectStatus<Quest>(
      await patchQuest(quest.id, { status: 'SHIPPED', pinned: true }),
      200,
    )

    expect(updated).toMatchObject({
      title: 'GIFTRO',
      stack: ['React', 'Canvas'],
      status: 'SHIPPED',
      pinned: true,
    })
  })

  it('rejects a wallet that does not own the quest', async () => {
    const quest = await expectStatus<Quest>(await addQuest('niraj'), 201)
    const response = await patchQuest(quest.id, { title: 'X' }, ORG_WALLET)
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('round-trips the stack array and a null date', async () => {
    const quest = await expectStatus<Quest>(await addQuest('niraj'), 201)
    const updated = await expectStatus<Quest>(
      await patchQuest(quest.id, { stack: ['Rust', 'WASM'], datedOn: null }),
      200,
    )

    expect(updated.stack).toEqual(['Rust', 'WASM'])
    expect(updated.datedOn).toBeNull()

    const refetched = await expectStatus<Quest>(await handleGetQuest(db(), quest.id), 200)
    expect(refetched.stack).toEqual(['Rust', 'WASM'])
  })

  it('404s for an unknown id', async () => {
    expect((await patchQuest('missing-id', { title: 'X' })).status).toBe(404)
  })
})

describe('DELETE /api/quest/:id', () => {
  it('removes the quest once, then reports it gone', async () => {
    const quest = await expectStatus<Quest>(await addQuest('niraj'), 201)

    expect((await deleteQuest(quest.id)).status).toBe(204)
    expect((await deleteQuest(quest.id)).status).toBe(404)
    expect((await handleGetQuest(db(), quest.id)).status).toBe(404)
  })
})
