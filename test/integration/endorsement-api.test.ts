/**
 * Endorsements end to end against real D1: who may write, who may delete,
 * who may hide, and the pair uniqueness that makes the last two meaningful.
 *
 * The wallet is a session fixture, not a signature -- `auth-session-api.test.ts`
 * covers the token itself, and what matters here is that every handler resolves
 * the actor from the cookie rather than from anything the caller sent.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleCreateEndorsement,
  handleDeleteEndorsement,
  handleHideEndorsement,
  handleListEndorsements,
} from '../../src/lib/api/endorsement'
import type { EndorsementOnSheet } from '../../src/lib/db/endorsement'
import { findProfileByHandle, insertProfile, type Profile } from '../../src/lib/db/profile'
import {
  del,
  expectStatus,
  jsonRequest,
  post,
  truncate,
  type ApiErrorBody,
} from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ALICE = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const BOB = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const CAROL = '4Nd1mBQtrMJVYVfKf2v8yiYvNGrPxVPRnDqbXQ9LxpXo'
/** Never gets a profile: proves the 403 branch. */
const DAVE = 'Gg6gTQ9pBq5d8vJjRk4nE3sW2xY1zA7mC6uL5hK8pN4r'

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const seed = async (handle: string, ownerId: string | null = null): Promise<Profile> => {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
    ownerId,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}`)
  return result.profile
}

const create = async (wallet: string, handle: string, body: unknown) =>
  handleCreateEndorsement(db(), handle, post(body, await headersFor(wallet)), session.config)

const remove = async (wallet: string, id: string) =>
  handleDeleteEndorsement(db(), id, del(await headersFor(wallet)), session.config)

const hide = async (wallet: string, id: string, hidden = true) =>
  handleHideEndorsement(
    db(),
    id,
    jsonRequest('PATCH', { hidden }, await headersFor(wallet)),
    session.config,
  )

beforeEach(async () => {
  await truncate(db())
})

describe('POST /api/profile/:handle/endorsements', () => {
  beforeEach(async () => {
    await seed('alice', ALICE)
    await seed('bob', BOB)
    await seed('carol', CAROL)
  })

  it('requires a session', async () => {
    const response = await handleCreateEndorsement(
      db(),
      'bob',
      post({ body: 'Solid builder.' }),
      session.config,
    )
    expect(response.status).toBe(401)
  })

  it('requires the wallet to own a profile', async () => {
    const response = await create(DAVE, 'bob', { body: 'Solid builder.' })
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('404s an unknown target', async () => {
    expect((await create(ALICE, 'nobody', { body: 'Hi.' })).status).toBe(404)
  })

  it('refuses endorsing yourself', async () => {
    const response = await create(ALICE, 'alice', { body: 'I am great.' })
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.fields).toContainEqual({ field: 'handle', reason: 'SELF' })
  })

  it('rejects an empty or oversized body before writing', async () => {
    expect((await create(ALICE, 'bob', { body: '  ' })).status).toBe(422)
    expect((await create(ALICE, 'bob', { body: 'a'.repeat(281) })).status).toBe(422)
  })

  it('writes one endorsement and bumps the target rev', async () => {
    const before = await findProfileByHandle(db(), 'bob')

    const response = await create(ALICE, 'bob', { body: ' Ships small things. ' })
    const endorsement = await expectStatus<EndorsementOnSheet>(response, 201)
    expect(endorsement).toMatchObject({
      body: 'Ships small things.',
      endorserHandle: 'alice',
      endorserDisplayName: 'ALICE',
    })

    const after = await findProfileByHandle(db(), 'bob')
    expect(after!.rev).toBe(before!.rev + 1)
  })

  it('allows one endorsement per pair, and the second is a 409', async () => {
    await expectStatus(await create(ALICE, 'bob', { body: 'First.' }), 201)
    const duplicate = await create(ALICE, 'bob', { body: 'Second.' })
    const body = await expectStatus<ApiErrorBody>(duplicate, 409)
    expect(body.error.code).toBe('ALREADY_EXISTS')

    // Different pair, different row.
    await expectStatus(await create(CAROL, 'bob', { body: 'Also good.' }), 201)
  })
})

describe('GET /api/profile/:handle/endorsements', () => {
  it('lists visible endorsements newest first and 404s an unknown handle', async () => {
    await seed('alice', ALICE)
    await seed('bob', BOB)
    await seed('carol', CAROL)

    const first = await expectStatus<EndorsementOnSheet>(
      await create(ALICE, 'bob', { body: 'Older.' }),
      201,
    )
    await expectStatus(await create(CAROL, 'bob', { body: 'Newer.' }), 201)

    const listed = await expectStatus<{ endorsements: EndorsementOnSheet[] }>(
      await handleListEndorsements(db(), 'BOB'),
      200,
    )
    expect(listed.endorsements.map((entry) => entry.body)).toEqual(['Newer.', 'Older.'])

    // Hiding removes it from the public read but keeps the row.
    await expectStatus(await hide(BOB, first.id), 200)
    const afterHide = await expectStatus<{ endorsements: EndorsementOnSheet[] }>(
      await handleListEndorsements(db(), 'bob'),
      200,
    )
    expect(afterHide.endorsements.map((entry) => entry.id)).not.toContain(first.id)

    expect((await handleListEndorsements(db(), 'nobody')).status).toBe(404)
  })
})

describe('DELETE /api/endorsement/:id', () => {
  it('lets only the endorser delete it', async () => {
    await seed('alice', ALICE)
    await seed('bob', BOB)
    const endorsement = await expectStatus<EndorsementOnSheet>(
      await create(ALICE, 'bob', { body: 'Mine to delete.' }),
      201,
    )

    // The target hides, does not delete.
    const targetTries = await remove(BOB, endorsement.id)
    expect(targetTries.status).toBe(403)

    // Nor can a third profile.
    const otherTries = await remove(CAROL, endorsement.id)
    expect(otherTries.status).toBe(403)

    expect((await remove(ALICE, endorsement.id)).status).toBe(204)
    expect((await remove(ALICE, endorsement.id)).status).toBe(404)
  })
})

describe('PATCH /api/endorsement/:id', () => {
  it('lets only the target hide it, and hiding keeps the pair unique', async () => {
    await seed('alice', ALICE)
    await seed('bob', BOB)
    const endorsement = await expectStatus<EndorsementOnSheet>(
      await create(ALICE, 'bob', { body: 'Hide me.' }),
      201,
    )

    // The author cannot hide their own words to dodge a report.
    expect((await hide(ALICE, endorsement.id)).status).toBe(403)

    const before = await findProfileByHandle(db(), 'bob')
    expect((await hide(BOB, endorsement.id)).status).toBe(200)
    const after = await findProfileByHandle(db(), 'bob')
    expect(after!.rev).toBe(before!.rev + 1)

    const row = await db()
      .prepare('SELECT hidden_at FROM endorsement WHERE id = ?')
      .bind(endorsement.id)
      .first<{ hidden_at: string | null }>()
    expect(row?.hidden_at).not.toBeNull()

    // Hidden still occupies the pair: the author cannot re-post around it.
    const repost = await create(ALICE, 'bob', { body: 'Again.' })
    expect(repost.status).toBe(409)

    // And the target can put it back.
    expect((await hide(BOB, endorsement.id, false)).status).toBe(200)
    const listed = await expectStatus<{ endorsements: EndorsementOnSheet[] }>(
      await handleListEndorsements(db(), 'bob'),
      200,
    )
    expect(listed.endorsements.map((entry) => entry.id)).toContain(endorsement.id)
  })

  it('refuses a malformed body and an unknown id', async () => {
    await seed('alice', ALICE)
    await seed('bob', BOB)
    const endorsement = await expectStatus<EndorsementOnSheet>(
      await create(ALICE, 'bob', { body: 'Body.' }),
      201,
    )

    expect(
      (
        await handleHideEndorsement(
          db(),
          endorsement.id,
          jsonRequest('PATCH', { hidden: 'yes' }, await headersFor(BOB)),
          session.config,
        )
      ).status,
    ).toBe(422)

    expect((await hide(BOB, 'no-such-id')).status).toBe(404)
  })
})
