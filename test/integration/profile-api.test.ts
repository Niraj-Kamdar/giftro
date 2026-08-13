import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  handleCreateProfile,
  handleDeleteProfile,
  handleGetProfile,
  handlePatchProfile,
} from '../../src/lib/api/profile'
import type { Profile } from '../../src/lib/db/profile'
import { expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB

const NIRAJ = {
  handle: 'niraj',
  kind: 'USER',
  displayName: 'NIRAJ KAMDAR',
  joinedOn: '2021-03-01',
}

const create = (body: unknown = NIRAJ) => handleCreateProfile(db(), post(body))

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
      rev: 1,
    })
    expect(profile.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  // The schema stores handles case-sensitively on purpose; this is the seam
  // where that responsibility is discharged.
  it('stores the normalised handle, so casing cannot fork an identity', async () => {
    await expectStatus(await create({ ...NIRAJ, handle: 'NiRaJ' }), 201)

    const conflict = await create({ ...NIRAJ, handle: 'niraj' })
    const body = await expectStatus<ApiErrorBody>(conflict, 409)
    expect(body.error.code).toBe('HANDLE_TAKEN')
  })

  it('shares one handle namespace with organisations', async () => {
    await expectStatus(await create(), 201)

    const conflict = await create({ ...NIRAJ, kind: 'ORG', displayName: 'IMPOSTOR' })
    expect(conflict.status).toBe(409)
  })

  it('rejects a malformed body before it reaches the database', async () => {
    const response = await handleCreateProfile(db(), post('{not json'))
    const body = await expectStatus<ApiErrorBody>(response, 400)
    expect(body.error.code).toBe('INVALID_JSON')
  })

  it('reports every rejected field in one response', async () => {
    const response = await create({ handle: 'new', kind: 'BOT' })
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

  it('resolves regardless of the casing in the URL', async () => {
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

  it('updates only the supplied fields and bumps rev', async () => {
    const updated = await expectStatus<Profile>(
      await handlePatchProfile(db(), 'niraj', patch({ bio: 'Small sharp tools.' })),
      200,
    )

    expect(updated).toMatchObject({
      bio: 'Small sharp tools.',
      displayName: 'NIRAJ KAMDAR',
      rev: 2,
    })
  })

  it('clears a column when the field is null', async () => {
    await handlePatchProfile(db(), 'niraj', patch({ title: 'BUILDER' }))
    const cleared = await expectStatus<Profile>(
      await handlePatchProfile(db(), 'niraj', patch({ title: null })),
      200,
    )
    expect(cleared.title).toBeNull()
  })

  // rev drives every downstream cache key, so an edit that changed nothing must
  // not invalidate anything.
  it('leaves rev alone for an empty patch', async () => {
    const unchanged = await expectStatus<Profile>(
      await handlePatchProfile(db(), 'niraj', patch({})),
      200,
    )
    expect(unchanged.rev).toBe(1)
  })

  it('refuses to move a profile to another handle or kind', async () => {
    const updated = await expectStatus<Profile>(
      await handlePatchProfile(db(), 'niraj', patch({ handle: 'someone-else', kind: 'ORG' })),
      200,
    )

    expect(updated).toMatchObject({ handle: 'niraj', kind: 'USER' })
    expect((await handleGetProfile(db(), 'someone-else')).status).toBe(404)
  })

  it('404s for an unknown handle', async () => {
    const response = await handlePatchProfile(db(), 'ghost', patch({ bio: 'hi' }))
    expect(response.status).toBe(404)
  })
})

describe('DELETE /api/profile/:handle', () => {
  it('removes the profile once, then reports it gone', async () => {
    await create()

    expect((await handleDeleteProfile(db(), 'NIRAJ')).status).toBe(204)
    expect((await handleDeleteProfile(db(), 'niraj')).status).toBe(404)
    expect((await handleGetProfile(db(), 'niraj')).status).toBe(404)
  })
})
