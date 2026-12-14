import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile, handleGetProfile } from '../../src/lib/api/profile'
import {
  handleCreateOrgRequest,
  handleDecideOrgRequest,
  handleListOrgRequests,
} from '../../src/lib/api/orgRequest'
import type { OrgRequest } from '../../src/lib/db/orgRequest'
import type { Profile } from '../../src/lib/db/profile'
import { expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const REQUEST = {
  handle: 'superteam-th',
  kind: 'ORG',
  displayName: 'SUPERTEAM THAILAND',
  joinedOn: '2024-01-01',
  contact: 'lead@superteam.fun',
  note: 'Regional guild. Happy to verify from the org X account.',
}

const ORG_FILER_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const file = async (body: unknown = REQUEST, wallet = ORG_FILER_WALLET) =>
  handleCreateOrgRequest(db(), post(body, await headersFor(wallet)), session.config)
const list = (query = '') =>
  handleListOrgRequests(db(), new URL(`https://giftro.fun/api/admin/org-requests${query}`))
const decide = (id: string, body: unknown) => handleDecideOrgRequest(db(), id, post(body))

// Each call defaults to its own fresh wallet — these exist to set up an
// incumbent profile to test against, not to test ownership themselves, and a
// test that claims two different handles needs two different wallets anyway.
const claim = async (handle: string, displayName = 'SOMEONE', wallet: string = crypto.randomUUID()) =>
  handleCreateProfile(
    db(),
    post({ handle, kind: 'USER', displayName, joinedOn: '2021-03-01' }, await headersFor(wallet)),
    session.config,
  )

beforeEach(() => truncate(db()))

describe('POST /api/org-request', () => {
  it('files a pending request carrying the profile it would create', async () => {
    const created = await expectStatus<OrgRequest>(await file(), 201)

    expect(created).toMatchObject({
      handle: 'superteam-th',
      contact: 'lead@superteam.fun',
      status: 'PENDING',
      profileId: null,
      claimedBy: null,
    })
    expect(created.profile).toMatchObject({ handle: 'superteam-th', kind: 'ORG' })
  })

  it('rejects a request with no wallet at all', async () => {
    const response = await handleCreateOrgRequest(db(), post(REQUEST), session.config)
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  // The whole reason the queue exists: an org whose name is already somebody
  // else's handle is the case a human has to look at, not one to turn away.
  it('accepts a request for a handle that is already claimed', async () => {
    await expectStatus(await claim('superteam-th', 'NOT THE ORG'), 201)

    const created = await expectStatus<OrgRequest>(await file(), 201)
    expect(created.status).toBe('PENDING')
    expect(created.claimedBy).toMatchObject({ kind: 'USER', displayName: 'NOT THE ORG' })
  })

  it('normalises the handle the same way a claim does', async () => {
    const created = await expectStatus<OrgRequest>(
      await file({ ...REQUEST, handle: 'SuperTeam-TH' }),
      201,
    )
    expect(created.handle).toBe('superteam-th')
  })

  it('rejects a request with no way to reach the asker', async () => {
    const withoutContact: Record<string, unknown> = { ...REQUEST }
    delete withoutContact.contact

    const body = await expectStatus<ApiErrorBody>(await file(withoutContact), 422)

    expect(body.error.fields).toEqual(
      expect.arrayContaining([{ field: 'contact', reason: 'REQUIRED' }]),
    )
  })

  // A person does not need approval, so a USER body here is a client pointing
  // at the wrong endpoint rather than a request to queue up.
  it('refuses to queue a person', async () => {
    const body = await expectStatus<ApiErrorBody>(await file({ ...REQUEST, kind: 'USER' }), 422)
    expect(body.error.fields).toEqual(
      expect.arrayContaining([{ field: 'kind', reason: 'NOT_ALLOWED' }]),
    )
  })
})

describe('GET /api/admin/org-requests', () => {
  it('lists the queue oldest first, and filters by status', async () => {
    const first = await expectStatus<OrgRequest>(await file(), 201)
    await expectStatus(await file({ ...REQUEST, handle: 'another-org' }), 201)
    await decide(first.id, { decision: 'REJECT', note: 'Not verifiable.' })

    const all = await expectStatus<{ requests: OrgRequest[] }>(await list(), 200)
    expect(all.requests).toHaveLength(2)

    const pending = await expectStatus<{ requests: OrgRequest[] }>(
      await list('?status=PENDING'),
      200,
    )
    expect(pending.requests.map((request) => request.handle)).toEqual(['another-org'])
  })

  it('rejects a status it cannot mean', async () => {
    const body = await expectStatus<ApiErrorBody>(await list('?status=MAYBE'), 422)
    expect(body.error.code).toBe('VALIDATION_FAILED')
  })
})

describe('POST /api/admin/org-request/:id', () => {
  it('creates the org from the payload the requester authored', async () => {
    const request = await expectStatus<OrgRequest>(
      await file({ ...REQUEST, bio: 'Builders in Bangkok.', title: 'REGIONAL GUILD' }),
      201,
    )

    const decided = await expectStatus<{ request: OrgRequest; profile: Profile }>(
      await decide(request.id, { decision: 'APPROVE' }),
      200,
    )

    expect(decided.request).toMatchObject({ status: 'APPROVED', profileId: decided.profile.id })
    expect(decided.profile).toMatchObject({
      handle: 'superteam-th',
      kind: 'ORG',
      displayName: 'SUPERTEAM THAILAND',
      bio: 'Builders in Bangkok.',
      title: 'REGIONAL GUILD',
      ownerId: ORG_FILER_WALLET,
    })

    const sheet = await expectStatus<Profile>(await handleGetProfile(db(), 'superteam-th'), 200)
    expect(sheet.kind).toBe('ORG')
  })

  it('refuses to approve over a claimed handle until the admin says where it goes', async () => {
    await claim('superteam-th', 'IMPOSTOR')
    const request = await expectStatus<OrgRequest>(await file(), 201)

    const body = await expectStatus<ApiErrorBody>(
      await decide(request.id, { decision: 'APPROVE' }),
      409,
    )
    expect(body.error.code).toBe('HANDLE_TAKEN')

    // Nothing moved: the incumbent still holds it and the request is still open.
    const incumbent = await expectStatus<Profile>(await handleGetProfile(db(), 'superteam-th'), 200)
    expect(incumbent.displayName).toBe('IMPOSTOR')
  })

  it('moves the incumbent aside and hands the handle over', async () => {
    const incumbent = await expectStatus<Profile>(await claim('superteam-th', 'IMPOSTOR'), 201)
    const request = await expectStatus<OrgRequest>(await file(), 201)

    const decided = await expectStatus<{ profile: Profile }>(
      await decide(request.id, { decision: 'APPROVE', releaseTo: 'impostor-1' }),
      200,
    )

    expect(decided.profile).toMatchObject({ handle: 'superteam-th', kind: 'ORG' })

    // Renamed, not deleted — a moderation call should not destroy what someone
    // wrote — and its rev moved, because its URL did.
    const moved = await expectStatus<Profile>(await handleGetProfile(db(), 'impostor-1'), 200)
    expect(moved).toMatchObject({ id: incumbent.id, displayName: 'IMPOSTOR' })
    expect(moved.rev).toBe(incumbent.rev + 1)
  })

  it('will not park the incumbent on a handle that is also taken', async () => {
    await claim('superteam-th', 'IMPOSTOR')
    await claim('impostor-1', 'SOMEONE ELSE')
    const request = await expectStatus<OrgRequest>(await file(), 201)

    const body = await expectStatus<ApiErrorBody>(
      await decide(request.id, { decision: 'APPROVE', releaseTo: 'impostor-1' }),
      409,
    )
    expect(body.error.code).toBe('RELEASE_TAKEN')
    expect((await handleGetProfile(db(), 'superteam-th')).status).toBe(200)
  })

  it('records a rejection with its reason, and creates nothing', async () => {
    const request = await expectStatus<OrgRequest>(await file(), 201)

    const decided = await expectStatus<{ request: OrgRequest }>(
      await decide(request.id, { decision: 'REJECT', note: 'Could not verify.' }),
      200,
    )

    expect(decided.request).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'Could not verify.',
      profileId: null,
    })
    expect(decided.request.decidedAt).not.toBeNull()
    expect((await handleGetProfile(db(), 'superteam-th')).status).toBe(404)
  })

  it('answers a second decision on the same request', async () => {
    const request = await expectStatus<OrgRequest>(await file(), 201)
    await decide(request.id, { decision: 'APPROVE' })

    const body = await expectStatus<ApiErrorBody>(
      await decide(request.id, { decision: 'REJECT' }),
      409,
    )
    expect(body.error.code).toBe('ALREADY_DECIDED')
  })

  // A POST is retried by clients after a timeout, by admins after a double
  // click, and by two tabs at once. The approval already happened, so the
  // honest answer is the org it produced -- not a 409 that reads like failure.
  it('replays an approval idempotently', async () => {
    const request = await expectStatus<OrgRequest>(await file(), 201)

    const first = await expectStatus<{ request: OrgRequest; profile: Profile }>(
      await decide(request.id, { decision: 'APPROVE' }),
      200,
    )
    const replay = await expectStatus<{ request: OrgRequest; profile: Profile }>(
      await decide(request.id, { decision: 'APPROVE' }),
      200,
    )

    expect(replay.profile.id).toBe(first.profile.id)
    expect(replay.request.status).toBe('APPROVED')
    expect(replay.request.profileId).toBe(first.profile.id)

    // Still one org, not two: the replay returned the existing row.
    const sheet = await expectStatus<Profile>(await handleGetProfile(db(), 'superteam-th'), 200)
    expect(sheet.id).toBe(first.profile.id)
  })

  // One wallet, one profile is a schema rule, not a check the handler happens
  // to remember -- so the org's owner wallet having a sheet already has to be
  // refused by the database even when the request reaches the insert.
  it('refuses to give a wallet a second profile', async () => {
    await expectStatus(await claim('filer-personal', 'THE FILER', ORG_FILER_WALLET), 201)
    const request = await expectStatus<OrgRequest>(await file(), 201)

    const body = await expectStatus<ApiErrorBody>(
      await decide(request.id, { decision: 'APPROVE' }),
      409,
    )
    expect(body.error.code).toBe('FORBIDDEN')

    const pending = await expectStatus<{ requests: OrgRequest[] }>(await list('?status=PENDING'), 200)
    expect(pending.requests.map((entry) => entry.id)).toEqual([request.id])
  })

  it('404s for a request that never existed', async () => {
    const response = await decide(crypto.randomUUID(), { decision: 'APPROVE' })
    expect(response.status).toBe(404)
  })

  it('rejects a decision it cannot read', async () => {
    const request = await expectStatus<OrgRequest>(await file(), 201)
    const body = await expectStatus<ApiErrorBody>(
      await decide(request.id, { decision: 'MAYBE' }),
      422,
    )
    expect(body.error.fields).toEqual(
      expect.arrayContaining([{ field: 'decision', reason: 'NOT_ALLOWED' }]),
    )
  })
})
