import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile } from '../../src/lib/api/profile'
import {
  handleCreateSavedSearch,
  handleDeleteSavedSearch,
  handleListSavedSearches,
} from '../../src/lib/api/search'
import type { SavedSearch } from '../../src/lib/db/discovery'
import { del, expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const createProfile = async (handle: string, wallet: string) =>
  handleCreateProfile(
    db(),
    post({ handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2021-03-01' }, await headersFor(wallet)),
    session.config,
  )

const list = async (wallet: string) =>
  handleListSavedSearches(db(), new Request('https://giftro.fun/api/saved-searches', { headers: await headersFor(wallet) }), session.config)

const create = async (body: unknown, wallet: string) =>
  handleCreateSavedSearch(db(), post(body, await headersFor(wallet)), session.config)

const remove = async (id: string, wallet: string) =>
  handleDeleteSavedSearch(db(), id, del(await headersFor(wallet)), session.config)

beforeEach(() => truncate(db()))

describe('saved searches API', () => {
  it('refuses an anonymous caller for every method', async () => {
    for (const response of [
      await handleListSavedSearches(db(), new Request('https://giftro.fun/api/saved-searches'), session.config),
      await handleCreateSavedSearch(db(), post({ name: 'x', query: 'x' }), session.config),
      await handleDeleteSavedSearch(db(), 'x', del(), session.config),
    ]) {
      const body = await expectStatus<ApiErrorBody>(response, 401)
      expect(body.error.code).toBe('UNAUTHORIZED')
    }
  })

  it('refuses a signed-in wallet that has no profile yet', async () => {
    const response = await list(WALLET)
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('saves, names, lists and deletes one', async () => {
    await createProfile('niraj', WALLET)

    const created = await expectStatus<SavedSearch>(
      await create({ name: 'rust people', query: 'rust', kind: 'USER', sort: 'newest' }, WALLET),
      201,
    )
    expect(created).toMatchObject({
      name: 'rust people',
      query: 'rust',
      kind: 'USER',
      sort: 'newest',
    })

    const listed = await expectStatus<SavedSearch[]>(await list(WALLET), 200)
    expect(listed.map((saved) => saved.id)).toEqual([created.id])

    expect((await remove(created.id, WALLET)).status).toBe(204)
    expect(await expectStatus(await list(WALLET), 200)).toEqual([])
  })

  it('will not delete another profile\'s saved search', async () => {
    await createProfile('niraj', WALLET)
    await createProfile('ploy', OTHER_WALLET)

    const mine = await expectStatus<SavedSearch>(
      await create({ name: 'react', query: 'react' }, WALLET),
      201,
    )

    expect((await remove(mine.id, OTHER_WALLET)).status).toBe(404)
    expect(await expectStatus<SavedSearch[]>(await list(WALLET), 200)).toHaveLength(1)
  })

  it('rejects a bad body and a duplicate name', async () => {
    await createProfile('niraj', WALLET)

    const missing = await create({ query: 'react' }, WALLET)
    const missingBody = await expectStatus<ApiErrorBody>(missing, 422)
    expect(missingBody.error.fields?.[0]).toMatchObject({ field: 'name', reason: 'REQUIRED' })

    const badKind = await create({ name: 'x', query: 'x', kind: 'ADMIN' }, WALLET)
    expect((await expectStatus<ApiErrorBody>(badKind, 422)).error.fields?.[0]).toMatchObject({
      field: 'kind',
      reason: 'NOT_ALLOWED',
    })

    await expectStatus(await create({ name: 'same', query: 'a' }, WALLET), 201)
    const duplicate = await expectStatus<ApiErrorBody>(
      await create({ name: 'same', query: 'b' }, WALLET),
      409,
    )
    expect(duplicate.error.code).toBe('ALREADY_EXISTS')
  })

  it('404s deleting something that is already gone', async () => {
    await createProfile('niraj', WALLET)
    expect((await remove('no-such-id', WALLET)).status).toBe(404)
  })
})
