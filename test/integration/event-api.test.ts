// Events end to end against real D1: the org gate, slug uniqueness, RSVP and
// capacity, the check-in code, the attendance badge, and the duplicate guard.
// Handlers are called directly, like every other API suite.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile, handleGetProfile } from '../../src/lib/api/profile'
import { handleInviteOrgMember } from '../../src/lib/api/badge'
import {
  handleCancelEvent,
  handleCheckinEvent,
  handleCreateEvent,
  handleListOrgEvents,
  handleRotateCheckinCode,
  handleRsvpEvent,
  handleUpdateEvent,
} from '../../src/lib/api/event'
import { listBadgesByProfileId } from '../../src/lib/db/badge'
import { countRsvps, findEventById, type Event } from '../../src/lib/db/event'
import type { Profile } from '../../src/lib/db/profile'
import { del, expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const NIRAJ_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const MEMBER_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const VIEWER_WALLET = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T'
const STRANGER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'
const OTHER_ORG_WALLET = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const createProfile = async (
  handle: string,
  kind: 'USER' | 'ORG',
  wallet: string,
): Promise<Profile> => {
  const response = await handleCreateProfile(
    db(),
    post(
      { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
      await headersFor(wallet),
    ),
    session.config,
  )
  return expectStatus<Profile>(response, 201)
}

const profileId = async (handle: string): Promise<string> =>
  (await expectStatus<Profile>(await handleGetProfile(db(), handle), 200)).id

const addMember = async (wallet: string, role: 'ISSUER' | 'VIEWER'): Promise<void> => {
  const response = await handleInviteOrgMember(
    db(),
    'superteam-th',
    post({ wallet, role }, await headersFor(ORG_WALLET)),
    session.config,
  )
  expect(response.status).toBe(201)
}

const EVENT_BODY = {
  title: 'Devcon Meetup',
  startsAt: '2026-12-20T18:00:00Z',
  endsAt: '2026-12-20T21:00:00Z',
  location: 'Bangkok',
}

const createEvent = async (
  body: unknown = EVENT_BODY,
  handle = 'superteam-th',
  wallet = ORG_WALLET,
): Promise<Response> =>
  handleCreateEvent(db(), handle, post(body, await headersFor(wallet)), session.config)

const createEventOk = async (): Promise<{ event: Event; checkinCode: string }> =>
  expectStatus<{ event: Event; checkinCode: string }>(await createEvent(), 201)

const rsvp = async (id: string, status: string, wallet = NIRAJ_WALLET): Promise<Response> =>
  handleRsvpEvent(db(), id, post({ status }, await headersFor(wallet)), session.config)

const checkin = async (id: string, code: string, wallet = NIRAJ_WALLET): Promise<Response> =>
  handleCheckinEvent(db(), id, post({ code }, await headersFor(wallet)), session.config)

beforeEach(async () => {
  await truncate(db())
  await createProfile('superteam-th', 'ORG', ORG_WALLET)
  await createProfile('niraj', 'USER', NIRAJ_WALLET)
})

describe('POST /api/org/:handle/events', () => {
  it('creates an event with a check-in code for the owner', async () => {
    const { event, checkinCode } = await createEventOk()

    expect(event).toMatchObject({
      orgProfileId: await profileId('superteam-th'),
      slug: 'devcon-meetup',
      title: 'Devcon Meetup',
      location: 'Bangkok',
      status: 'SCHEDULED',
      capacity: null,
    })
    expect(event.startsAt).toBe('2026-12-20T18:00:00.000Z')
    expect(checkinCode).toMatch(/^[A-HJ-NP-Z2-9]{12}$/)
  })

  it('refuses an anonymous caller and a wallet that does not own the org', async () => {
    const anonymous = await handleCreateEvent(
      db(),
      'superteam-th',
      post(EVENT_BODY),
      session.config,
    )
    expect((await expectStatus<ApiErrorBody>(anonymous, 401)).error.code).toBe('UNAUTHORIZED')

    const stranger = await createEvent(EVENT_BODY, 'superteam-th', NIRAJ_WALLET)
    expect((await expectStatus<ApiErrorBody>(stranger, 403)).error.code).toBe('FORBIDDEN')
  })

  it('refuses a duplicate slug at the same org and allows it at another', async () => {
    await createEventOk()

    const duplicate = await createEvent(EVENT_BODY)
    expect((await expectStatus<ApiErrorBody>(duplicate, 409)).error.code).toBe('ALREADY_EXISTS')

    await createProfile('other-org', 'ORG', OTHER_ORG_WALLET)
    expect((await createEvent(EVENT_BODY, 'other-org', OTHER_ORG_WALLET)).status).toBe(201)
  })

  it('validates the window and the caps before writing', async () => {
    const reversed = await createEvent({ ...EVENT_BODY, endsAt: '2026-12-20T17:00:00Z' })
    const body = await expectStatus<ApiErrorBody>(reversed, 422)
    expect(body.error.fields).toEqual([{ field: 'endsAt', reason: 'MUST_BE_AFTER_START' }])

    expect((await createEvent({ ...EVENT_BODY, title: 'x'.repeat(121) })).status).toBe(422)
  })
})

describe('org roles', () => {
  it('lets an ISSUER write and a VIEWER only read', async () => {
    await addMember(MEMBER_WALLET, 'ISSUER')
    await addMember(VIEWER_WALLET, 'VIEWER')

    expect((await createEvent(EVENT_BODY, 'superteam-th', MEMBER_WALLET)).status).toBe(201)

    const viewerWrite = await createEvent(EVENT_BODY, 'superteam-th', VIEWER_WALLET)
    expect(viewerWrite.status).toBe(403)

    const viewerRead = await handleListOrgEvents(
      db(),
      'superteam-th',
      del(await headersFor(VIEWER_WALLET)),
      session.config,
    )
    expect(viewerRead.status).toBe(200)
  })

  it('lists the org events with counts for a member', async () => {
    await createEventOk()
    const response = await handleListOrgEvents(
      db(),
      'superteam-th',
      del(await headersFor(ORG_WALLET)),
      session.config,
    )
    const body = await expectStatus<{ events: { title: string; goingCount: number }[] }>(
      response,
      200,
    )
    expect(body.events).toHaveLength(1)
    expect(body.events[0]).toMatchObject({ title: 'Devcon Meetup', goingCount: 0 })
  })
})

describe('PATCH/DELETE /api/org/:handle/events/:id', () => {
  it('edits an event for the owner', async () => {
    const { event } = await createEventOk()

    const response = await handleUpdateEvent(
      db(),
      'superteam-th',
      event.id,
      patch({ title: 'Devcon Afterparty', capacity: 40 }, await headersFor(ORG_WALLET)),
      session.config,
    )
    const updated = await expectStatus<Event>(response, 200)
    expect(updated).toMatchObject({ title: 'Devcon Afterparty', capacity: 40 })
  })

  it('refuses a non-owner and hides another org’s event', async () => {
    const { event } = await createEventOk()

    const stranger = await handleUpdateEvent(
      db(),
      'superteam-th',
      event.id,
      patch({ title: 'Hijacked' }, await headersFor(NIRAJ_WALLET)),
      session.config,
    )
    expect(stranger.status).toBe(403)

    await createProfile('other-org', 'ORG', OTHER_ORG_WALLET)
    const foreign = await handleUpdateEvent(
      db(),
      'other-org',
      event.id,
      patch({ title: 'Hijacked' }, await headersFor(OTHER_ORG_WALLET)),
      session.config,
    )
    expect(foreign.status).toBe(404)
    expect((await findEventById(db(), event.id))?.title).toBe('Devcon Meetup')
  })

  it('cancels without deleting, and refuses RSVP/check-in afterwards', async () => {
    const { event, checkinCode } = await createEventOk()

    const response = await handleCancelEvent(
      db(),
      'superteam-th',
      event.id,
      del(await headersFor(ORG_WALLET)),
      session.config,
    )
    expect(response.status).toBe(204)
    expect((await findEventById(db(), event.id))?.status).toBe('CANCELLED')

    expect((await rsvp(event.id, 'GOING')).status).toBe(409)
    expect((await checkin(event.id, checkinCode)).status).toBe(409)
  })
})

describe('POST /api/event/:id/rsvp', () => {
  it('records each answer and counts it', async () => {
    const { event } = await createEventOk()

    const going = await expectStatus<{ status: string; counts: { going: number } }>(
      await rsvp(event.id, 'GOING'),
      200,
    )
    expect(going).toMatchObject({ status: 'GOING', counts: { going: 1 } })

    const maybe = await expectStatus<{ status: string; counts: { going: number; maybe: number } }>(
      await rsvp(event.id, 'MAYBE'),
      200,
    )
    // One person, one answer: the second replaces the first.
    expect(maybe).toMatchObject({ status: 'MAYBE', counts: { going: 0, maybe: 1 } })
  })

  it('requires a session and a profile', async () => {
    const { event } = await createEventOk()

    const anonymous = await handleRsvpEvent(
      db(),
      event.id,
      post({ status: 'GOING' }),
      session.config,
    )
    expect(anonymous.status).toBe(401)

    const noProfile = await rsvp(event.id, 'GOING', STRANGER_WALLET)
    expect((await expectStatus<ApiErrorBody>(noProfile, 403)).error.code).toBe('FORBIDDEN')
  })

  it('enforces capacity on GOING but not on MAYBE', async () => {
    await createProfile('ploy', 'USER', MEMBER_WALLET)
    const { event } = await createEventOk()
    await expectStatus(
      await handleUpdateEvent(
        db(),
        'superteam-th',
        event.id,
        patch({ capacity: 1 }, await headersFor(ORG_WALLET)),
        session.config,
      ),
      200,
    )

    await expectStatus(await rsvp(event.id, 'GOING'), 200)
    const full = await rsvp(event.id, 'GOING', MEMBER_WALLET)
    expect((await expectStatus<ApiErrorBody>(full, 409)).error.code).toBe('VALIDATION_FAILED')

    // A maybe is not taking the seat.
    expect((await rsvp(event.id, 'MAYBE', MEMBER_WALLET)).status).toBe(200)
    // Moving off GOING is always allowed.
    expect((await rsvp(event.id, 'CANCELLED')).status).toBe(200)
  })

  it('404s an unknown event', async () => {
    expect((await rsvp('nope', 'GOING')).status).toBe(404)
  })
})

describe('POST /api/event/:id/checkin', () => {
  it('checks in with the right code and issues an ATTENDANCE badge', async () => {
    const { event, checkinCode } = await createEventOk()

    const response = await expectStatus<{ badgeId: string | null; counts: { checkedIn: number } }>(
      await checkin(event.id, checkinCode),
      200,
    )
    expect(response.badgeId).not.toBeNull()
    expect(response.counts.checkedIn).toBe(1)

    const badges = await listBadgesByProfileId(db(), await profileId('niraj'))
    expect(badges).toHaveLength(1)
    expect(badges[0].kind).toBe('ATTENDANCE')
    expect(badges[0].issuerHandle).toBe('superteam-th')
  })

  it('refuses a wrong code and writes nothing', async () => {
    const { event } = await createEventOk()

    const response = await checkin(event.id, 'AAAAAAAAAAAA')
    expect((await expectStatus<ApiErrorBody>(response, 403)).error.code).toBe('FORBIDDEN')
    expect((await countRsvps(db(), event.id)).checkedIn).toBe(0)
  })

  it('refuses a second check-in and does not issue a second badge', async () => {
    const { event, checkinCode } = await createEventOk()
    await expectStatus(await checkin(event.id, checkinCode), 200)

    const again = await checkin(event.id, checkinCode)
    expect((await expectStatus<ApiErrorBody>(again, 409)).error.code).toBe('ALREADY_EXISTS')

    expect((await countRsvps(db(), event.id)).checkedIn).toBe(1)
    expect(await listBadgesByProfileId(db(), await profileId('niraj'))).toHaveLength(1)
  })

  it('requires a session', async () => {
    const { event, checkinCode } = await createEventOk()
    const response = await handleCheckinEvent(
      db(),
      event.id,
      post({ code: checkinCode }),
      session.config,
    )
    expect(response.status).toBe(401)
  })

  it('rotates the code: the old QR stops working, the new one works', async () => {
    const { event, checkinCode } = await createEventOk()

    const rotated = await expectStatus<{ code: string }>(
      await handleRotateCheckinCode(
        db(),
        'superteam-th',
        event.id,
        post({}, await headersFor(ORG_WALLET)),
        session.config,
      ),
      200,
    )
    expect(rotated.code).not.toBe(checkinCode)

    expect((await checkin(event.id, checkinCode)).status).toBe(403)
    expect((await checkin(event.id, rotated.code)).status).toBe(200)
  })
})

describe('0016 cascades', () => {
  it('removes an org’s events, RSVPs and check-ins with the org', async () => {
    const { event, checkinCode } = await createEventOk()
    await expectStatus(await rsvp(event.id, 'GOING'), 200)
    await expectStatus(await checkin(event.id, checkinCode), 200)

    await db()
      .prepare('DELETE FROM profile WHERE id = ?')
      .bind(await profileId('superteam-th'))
      .run()

    const events = await db().prepare('SELECT COUNT(*) AS n FROM event').first<{ n: number }>()
    const rsvps = await db().prepare('SELECT COUNT(*) AS n FROM event_rsvp').first<{ n: number }>()
    const checkins = await db()
      .prepare('SELECT COUNT(*) AS n FROM event_checkin')
      .first<{ n: number }>()
    expect([events?.n, rsvps?.n, checkins?.n]).toEqual([0, 0, 0])
  })
})
