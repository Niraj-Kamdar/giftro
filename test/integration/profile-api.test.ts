import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleGetSession } from '../../src/lib/api/auth'
import {
  handleCreateProfile,
  handleDeleteProfile,
  handleGetProfile,
  handlePatchProfile,
} from '../../src/lib/api/profile'
import { issueSession } from '../../src/lib/auth/session'
import {
  claimProfileOwner,
  insertProfile,
  type Profile,
} from '../../src/lib/db/profile'
import { del, expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'
import { memoryKv } from '../helpers/kv'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const NIRAJ = {
  handle: 'niraj',
  kind: 'USER' as const,
  displayName: 'NIRAJ KAMDAR',
  joinedOn: '2021-03-01',
}

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const create = async (body: unknown = NIRAJ, wallet = WALLET) =>
  handleCreateProfile(db(), post(body, await headersFor(wallet)), session.config)

beforeEach(() => truncate(db()))

describe('POST /api/profile', () => {
  it('creates a profile and points at it', async () => {
    const response = await create()
    const profile = await expectStatus<Profile>(response, 201)

    expect(response.headers.get('location')).toBe('/api/profile/niraj')
    expect(profile).toMatchObject({
      handle: 'niraj',
      kind: 'USER',
      displayName: 'NIRAJ KAMDAR',
      title: null,
      comms: [],
      ownerId: WALLET,
      rev: 1,
    })
    expect(profile.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('rejects a request from no wallet at all', async () => {
    const response = await handleCreateProfile(db(), post(NIRAJ), session.config)
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('refuses a second profile for a wallet that already owns one', async () => {
    await expectStatus(await create(), 201)

    const conflict = await create({ ...NIRAJ, handle: 'someone-else' })
    const body = await expectStatus<ApiErrorBody>(conflict, 409)
    expect(body.error.code).toBe('ALREADY_HAS_PROFILE')
  })

  // The handler's pre-check is not the guarantee -- two requests can pass it
  // together -- so the schema itself is held to the rule here, one layer below
  // the API. Migration 0029's unique owner index is what this fails without.
  it('refuses a second owned row at the database, not only in the handler', async () => {
    expect((await insertProfile(db(), NIRAJ, WALLET)).ok).toBe(true)

    const raced = await insertProfile(db(), { ...NIRAJ, handle: 'someone-else' }, WALLET)
    expect(raced).toEqual({ ok: false, reason: 'WALLET_TAKEN' })

    // The first row is untouched; the loser wrote nothing.
    const { results } = await db()
      .prepare('SELECT handle FROM profile WHERE owner_id = ?')
      .bind(WALLET)
      .all<{ handle: string }>()
    expect(results.map((row) => row.handle)).toEqual(['niraj'])
  })

  it('claims an ownerless profile at most once per wallet', async () => {
    const first = await insertProfile(db(), { ...NIRAJ, handle: 'first' }, null)
    const second = await insertProfile(db(), { ...NIRAJ, handle: 'second' }, null)
    if (!first.ok || !second.ok) throw new Error('seed failed')

    expect(await claimProfileOwner(db(), first.profile.id, OTHER_WALLET)).not.toBeNull()
    // A second claim by the same wallet is refused by the index, not thrown.
    expect(await claimProfileOwner(db(), second.profile.id, OTHER_WALLET)).toBeNull()

    // The loser is still claimable by somebody else.
    expect(await claimProfileOwner(db(), second.profile.id, WALLET)).not.toBeNull()
  })

  // The schema stores handles case-sensitively on purpose; this is the seam
  // where that responsibility is discharged.
  it('stores the normalised handle, so casing cannot fork an identity', async () => {
    await expectStatus(await create({ ...NIRAJ, handle: 'NiRaJ' }), 201)

    const conflict = await create({ ...NIRAJ, handle: 'niraj' }, OTHER_WALLET)
    const body = await expectStatus<ApiErrorBody>(conflict, 409)
    expect(body.error.code).toBe('HANDLE_TAKEN')
  })

  it('shares one handle namespace with organisations', async () => {
    await expectStatus(await create(), 201)

    const conflict = await create({ ...NIRAJ, kind: 'ORG', displayName: 'IMPOSTOR' }, OTHER_WALLET)
    expect(conflict.status).toBe(409)
  })

  it('rejects a malformed body before it reaches the database', async () => {
    const response = await handleCreateProfile(
      db(),
      post('{not json', await headersFor(WALLET)),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(response, 400)
    expect(body.error.code).toBe('INVALID_JSON')
  })

  it('reports every rejected field in one response', async () => {
    const response = await create({ handle: 'admin', kind: 'BOT' })
    const body = await expectStatus<ApiErrorBody>(response, 422)

    expect(body.error.code).toBe('VALIDATION_FAILED')
    expect(body.error.fields).toEqual(
      expect.arrayContaining([
        { field: 'handle', reason: 'RESERVED' },
        { field: 'kind', reason: 'NOT_ALLOWED' },
        { field: 'displayName', reason: 'REQUIRED' },
        { field: 'joinedOn', reason: 'REQUIRED' },
      ]),
    )
  })

  it('round-trips comms and the banner config through their JSON columns', async () => {
    const created = await expectStatus<Profile>(
      await create({
        ...NIRAJ,
        comms: [{ label: 'GITHUB', handle: 'Niraj-Kamdar', tone: 'lavender' }],
        bannerConfig: { introText: 'Hey there! I am', speed: 5 },
      }),
      201,
    )

    const fetched = await expectStatus<Profile>(await handleGetProfile(db(), 'niraj'), 200)
    expect(fetched.comms).toEqual(created.comms)
    expect(fetched.bannerConfig).toEqual({ introText: 'Hey there! I am', speed: 5 })
  })
})

describe('GET /api/profile/:handle', () => {
  beforeEach(async () => {
    await create()
  })

  it('resolves regardless of the casing in the URL, with no auth needed', async () => {
    const profile = await expectStatus<Profile>(await handleGetProfile(db(), 'NIRAJ'), 200)
    expect(profile.handle).toBe('niraj')
  })

  // A charset-invalid or reserved handle is a miss, not a client error — the
  // route is a lookup, and 400 would leak which handles are unclaimable.
  it('404s for an unknown, reserved or malformed handle', async () => {
    for (const handle of ['ghost', 'new', 'ni/raj', 'nirаj']) {
      expect((await handleGetProfile(db(), handle)).status).toBe(404)
    }
  })
})

describe('PATCH /api/profile/:handle', () => {
  beforeEach(async () => {
    await create()
  })

  const patchAs = async (wallet: string, body: unknown) =>
    handlePatchProfile(db(), 'niraj', patch(body, await headersFor(wallet)), session.config)

  it('updates only the supplied fields and bumps rev', async () => {
    const updated = await expectStatus<Profile>(
      await patchAs(WALLET, { bio: 'Small sharp tools.' }),
      200,
    )

    expect(updated).toMatchObject({
      bio: 'Small sharp tools.',
      displayName: 'NIRAJ KAMDAR',
      rev: 2,
    })
  })

  it('rejects a patch with no wallet at all', async () => {
    const response = await handlePatchProfile(db(), 'niraj', patch({ bio: 'hi' }), session.config)
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('rejects a patch from a wallet that does not own this profile', async () => {
    const response = await patchAs(OTHER_WALLET, { bio: 'hi' })
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('clears a column when the field is null', async () => {
    await patchAs(WALLET, { title: 'BUILDER' })
    const cleared = await expectStatus<Profile>(await patchAs(WALLET, { title: null }), 200)
    expect(cleared.title).toBeNull()
  })

  // rev drives every downstream cache key, so an edit that changed nothing must
  // not invalidate anything.
  it('leaves rev alone for an empty patch', async () => {
    const unchanged = await expectStatus<Profile>(await patchAs(WALLET, {}), 200)
    expect(unchanged.rev).toBe(1)
  })

  it('refuses to move a profile to another handle or kind', async () => {
    const updated = await expectStatus<Profile>(
      await patchAs(WALLET, { handle: 'someone-else', kind: 'ORG' }),
      200,
    )

    expect(updated).toMatchObject({ handle: 'niraj', kind: 'USER' })
    expect((await handleGetProfile(db(), 'someone-else')).status).toBe(404)
  })

  it('404s for an unknown handle', async () => {
    const response = await handlePatchProfile(
      db(),
      'ghost',
      patch({ bio: 'hi' }, await headersFor(WALLET)),
      session.config,
    )
    expect(response.status).toBe(404)
  })

  // Appearance is one opaque JSON column, read by the sheet's own resolver.
  // The API's job is only to round-trip it whole and to move `rev` with it.
  it('round-trips appearance and bumps rev', async () => {
    const appearance = {
      theme: 'violet',
      accent: '#ff00aa',
      layout: 'showcase',
      typography: 'large',
      avatarUrl: '/media/profiles/niraj/avatar-0123456789abcdef0123456789abcdef.png',
    }

    const updated = await expectStatus<Profile>(await patchAs(WALLET, { appearance }), 200)
    expect(updated.appearance).toEqual(appearance)
    expect(updated.rev).toBe(2)

    const fetched = await expectStatus<Profile>(await handleGetProfile(db(), 'niraj'), 200)
    expect(fetched.appearance).toEqual(appearance)
  })

  it('rejects an appearance that is not an object', async () => {
    const response = await patchAs(WALLET, { appearance: 'violet' })
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.fields).toEqual([{ field: 'appearance', reason: 'EXPECTED_OBJECT' }])
  })
})

describe('DELETE /api/profile/:handle', () => {
  it('removes the profile once, then reports it gone', async () => {
    await create()

    expect(
      (
        await handleDeleteProfile(
          db(),
          'NIRAJ',
          del(await headersFor(WALLET), { confirmHandle: 'niraj' }),
          session.config,
        )
      ).status,
    ).toBe(204)
    expect(
      (await handleDeleteProfile(db(), 'niraj', del(await headersFor(WALLET)), session.config))
        .status,
    ).toBe(404)
    expect((await handleGetProfile(db(), 'niraj')).status).toBe(404)
  })

  it('refuses to delete a profile the wallet does not own', async () => {
    await create()

    const response = await handleDeleteProfile(
      db(),
      'niraj',
      del(await headersFor(OTHER_WALLET)),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('revokes every session for the wallet once the profile is gone', async () => {
    const store = memoryKv()
    const config = { ...session.config, revocations: store }
    const token = await session.walletToken(WALLET)

    await expectStatus(
      await handleCreateProfile(db(), post(NIRAJ, authHeaders(token)), config),
      201,
    )
    await expectStatus(
      await handleDeleteProfile(
        db(),
        'niraj',
        del(authHeaders(token), { confirmHandle: 'niraj' }),
        config,
      ),
      204,
    )

    const read = (sessionToken: string) =>
      handleGetSession(
        db(),
        new Request('https://giftro.fun/api/auth/session', {
          headers: authHeaders(sessionToken),
        }),
        config,
      )

    expect((await read(token)).status).toBe(401)
    // A later sign-in still works: the revoke is a cutoff, not a ban.
    const fresh = await issueSession(WALLET, config.secret, Date.now() + 1000)
    expect((await read(fresh)).status).toBe(200)
  })
})
