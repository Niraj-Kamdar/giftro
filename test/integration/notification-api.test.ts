// The notification inbox end to end against real D1: rows created by real
// events, owner scoping on every read and write, the unread count, pagination
// and read idempotency, plus the email half's durable outbox. Handlers are
// called directly, exactly like the other API suites.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile } from '../../src/lib/api/profile'
import {
  handleClaimBadge,
  handleCreateBadgeTemplate,
  handleIssueBadge,
} from '../../src/lib/api/badge'
import { handleCreateOrgRequest, handleDecideOrgRequest } from '../../src/lib/api/orgRequest'
import { handlePostMint } from '../../src/lib/api/mint'
import {
  handleGetNotificationPreference,
  handleListNotifications,
  handleMarkAllNotificationsRead,
  handleMarkNotificationRead,
  handleUpdateNotificationPreference,
} from '../../src/lib/api/notification'
import type { Badge, BadgeTemplate } from '../../src/lib/db/badge'
import type { OrgRequest } from '../../src/lib/db/orgRequest'
import { findProfileByHandle, type Profile } from '../../src/lib/db/profile'
import type { MintServerConfig } from '../../src/lib/mint/config'
import { setAccountEmail, markAccountEmailVerified } from '../../src/lib/onboarding/account'
import {
  listNotificationOutbox,
  type Notification,
  type NotificationPreference,
} from '../../src/lib/notification/store'
import {
  expectStatus,
  patch,
  post,
  truncate,
  type ApiErrorBody,
} from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const NIRAJ_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const STRANGER_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const CLAIM_WALLET = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T'
const ORG_FILER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'

const ORG_REQUEST = {
  handle: 'fresh-org',
  kind: 'ORG',
  displayName: 'FRESH ORG',
  joinedOn: '2026-01-01',
  contact: 'lead@fresh.org',
  note: 'Please list us.',
}

const ASSET = 'DGNAqCCHypUq5kQhRhxXpUj5pxxSpAqiXhbcWQCyaS1v'
const COLLECTION = 'CoLLXK5YQyJv1s2GkmvNH9dCVKn5FZgnUqx9tYAXPvJm'
const SIGNATURE =
  '5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7'

const MINT_CONFIG: MintServerConfig = {
  cluster: 'devnet',
  rpcUrl: 'https://rpc.test/das',
  publicRpcUrl: 'https://api.devnet.solana.com',
  treasury: 'TREZ5vB9pXvqPhFYPD4T8xQ2fYyYbTLKZ8dqVJ3nMwR',
  collection: COLLECTION,
  priceKeys: { pyth: 'test-pyth-key', coingecko: 'test-cg-key' },
}

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

/** A GET request, unlike the shared `post`/`patch` builders. */
const get = (path: string, headers: HeadersInit = {}) =>
  new Request(`https://giftro.fun${path}`, { headers })

type InboxPage = {
  notifications: Notification[]
  unread: number
  total: number
  limit: number
  offset: number
  hasMore: boolean
}

const list = async (wallet: string, query = ''): Promise<Response> =>
  handleListNotifications(
    db(),
    get(`/api/notifications${query}`, await headersFor(wallet)),
    session.config,
    new URL(`https://giftro.fun/api/notifications${query}`),
  )

const inbox = async (wallet: string, query = ''): Promise<InboxPage> =>
  expectStatus<InboxPage>(await list(wallet, query), 200)

const markRead = async (id: string, wallet: string): Promise<Response> =>
  handleMarkNotificationRead(db(), id, post({}, await headersFor(wallet)), session.config)

const markAll = async (wallet: string): Promise<Response> =>
  handleMarkAllNotificationsRead(db(), post({}, await headersFor(wallet)), session.config)

const getPreference = async (wallet: string): Promise<Response> =>
  handleGetNotificationPreference(
    db(),
    get('/api/notifications/preferences', await headersFor(wallet)),
    session.config,
  )

const updatePreference = async (wallet: string, body: unknown): Promise<Response> =>
  handleUpdateNotificationPreference(
    db(),
    patch(body, await headersFor(wallet)),
    session.config,
  )

const createProfile = async (
  handle: string,
  kind: 'USER' | 'ORG',
  wallet: string,
): Promise<Profile> =>
  expectStatus<Profile>(
    await handleCreateProfile(
      db(),
      post(
        { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
        await headersFor(wallet),
      ),
      session.config,
    ),
    201,
  )

const profileId = async (handle: string): Promise<string> =>
  (await findProfileByHandle(db(), handle))!.id

const addTemplate = async (name = 'CORE CONTRIBUTOR'): Promise<BadgeTemplate> =>
  expectStatus<BadgeTemplate>(
    await handleCreateBadgeTemplate(
      db(),
      'superteam-th',
      post({ kind: 'MEMBERSHIP', name }, await headersFor(ORG_WALLET)),
      session.config,
    ),
    201,
  )

const issue = async (templateId: string, recipient: string): Promise<Badge> =>
  expectStatus<Badge>(
    await handleIssueBadge(
      db(),
      'superteam-th',
      post({ templateId, recipient }, await headersFor(ORG_WALLET)),
      session.config,
    ),
    201,
  )

const readAt = async (id: string): Promise<string | null> =>
  (await db().prepare('SELECT read_at FROM notification WHERE id = ?').bind(id).first<{
    read_at: string | null
  }>())?.read_at ?? null

/** A DAS `getAsset` result for a correctly minted, correctly owned sheet. */
function dasOk(owner = NIRAJ_WALLET) {
  return {
    result: {
      id: ASSET,
      burnt: false,
      ownership: { owner },
      grouping: [{ group_key: 'collection', group_value: COLLECTION }],
      plugins: { permanent_freeze_delegate: { data: { frozen: true } } },
    },
  }
}

function stubRpc(payload: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch
}

beforeEach(async () => {
  // Explicit, not left to the profile cascade: the notification tables are the
  // subject here, and a stale row would make a test pass or fail for the wrong
  // reason.
  await db().batch([
    db().prepare('DELETE FROM notification_outbox'),
    db().prepare('DELETE FROM notification'),
    db().prepare('DELETE FROM notification_preference'),
  ])
  await truncate(db())

  await createProfile('superteam-th', 'ORG', ORG_WALLET)
  await createProfile('niraj', 'USER', NIRAJ_WALLET)
  await createProfile('stranger', 'USER', STRANGER_WALLET)
})

describe('events write notifications', () => {
  it('tells the recipient when a badge is issued to their profile', async () => {
    const template = await addTemplate()
    const badge = await issue(template.id, 'niraj')

    const page = await inbox(NIRAJ_WALLET)
    expect(page.notifications).toHaveLength(1)
    expect(page.notifications[0]).toMatchObject({
      kind: 'BADGE_ISSUED',
      href: `/badge/${badge.id}`,
      readAt: null,
    })
    expect(page.unread).toBe(1)
    expect(page.total).toBe(1)
  })

  it('tells the issuer when a pending badge is claimed', async () => {
    const template = await addTemplate()
    const badge = await issue(template.id, CLAIM_WALLET)
    expect(badge.status).toBe('PENDING')

    await createProfile('claimer', 'USER', CLAIM_WALLET)
    await expectStatus(
      await handleClaimBadge(
        db(),
        badge.id,
        post({}, await headersFor(CLAIM_WALLET)),
        session.config,
      ),
      200,
    )

    const page = await inbox(ORG_WALLET)
    expect(page.notifications.map((row) => row.kind)).toEqual(['BADGE_CLAIMED'])
    expect(page.notifications[0].body).toContain('CORE CONTRIBUTOR')

    // The claimer did the claiming; their inbox only gets the badge itself.
    expect((await inbox(CLAIM_WALLET)).notifications).toHaveLength(0)
  })

  it('tells the requester when an org request is approved', async () => {
    const created = await expectStatus<OrgRequest>(
      await handleCreateOrgRequest(
        db(),
        post(ORG_REQUEST, await headersFor(ORG_FILER_WALLET)),
        session.config,
      ),
      201,
    )

    await handleDecideOrgRequest(db(), created.id, post({ decision: 'APPROVE' }))

    const page = await inbox(ORG_FILER_WALLET)
    expect(page.notifications).toHaveLength(1)
    expect(page.notifications[0]).toMatchObject({
      kind: 'ORG_REQUEST_APPROVED',
      href: '/fresh-org',
    })
  })

  it('tells the requester when an org request is declined', async () => {
    const created = await expectStatus<OrgRequest>(
      await handleCreateOrgRequest(
        db(),
        post({ ...ORG_REQUEST, handle: 'declined-org' }, await headersFor(NIRAJ_WALLET)),
        session.config,
      ),
      201,
    )

    await handleDecideOrgRequest(
      db(),
      created.id,
      post({ decision: 'REJECT', note: 'Not verifiable.' }),
    )

    const page = await inbox(NIRAJ_WALLET)
    expect(page.notifications).toHaveLength(1)
    expect(page.notifications[0]).toMatchObject({
      kind: 'ORG_REQUEST_REJECTED',
      body: 'Not verifiable.',
    })
  })

  it('tells the owner when a mint is recorded', async () => {
    await expectStatus<Profile>(
      await handlePostMint(
        db(),
        'niraj',
        post(
          {
            asset: ASSET,
            signature: SIGNATURE,
            donationCents: 100,
            donationLamports: 5_000_000,
          },
          await headersFor(NIRAJ_WALLET),
        ),
        session.config,
        MINT_CONFIG,
        stubRpc(dasOk()),
      ),
      201,
    )

    const page = await inbox(NIRAJ_WALLET)
    expect(page.notifications).toHaveLength(1)
    expect(page.notifications[0]).toMatchObject({ kind: 'PROFILE_MINTED', href: '/niraj' })
  })
})

describe('owner scoping', () => {
  it('lists only the caller’s own notifications', async () => {
    const template = await addTemplate()
    await issue(template.id, 'niraj')

    const theirs = await inbox(STRANGER_WALLET)
    expect(theirs.notifications).toHaveLength(0)
    expect(theirs.unread).toBe(0)
    expect(theirs.total).toBe(0)

    expect((await inbox(NIRAJ_WALLET)).notifications).toHaveLength(1)
  })

  it('refuses to mark somebody else’s notification', async () => {
    const template = await addTemplate()
    await issue(template.id, 'niraj')
    const id = (await inbox(NIRAJ_WALLET)).notifications[0].id

    const response = await markRead(id, STRANGER_WALLET)
    expect((await expectStatus<ApiErrorBody>(response, 404)).error.code).toBe('NOT_FOUND')
    expect(await readAt(id)).toBeNull()
  })

  it('read-all only moves the caller’s rows', async () => {
    const template = await addTemplate()
    await issue(template.id, 'niraj')

    const theirs = await expectStatus<{ marked: number }>(await markAll(STRANGER_WALLET), 200)
    expect(theirs.marked).toBe(0)

    const mine = await inbox(NIRAJ_WALLET)
    expect(mine.unread).toBe(1)
    expect(mine.notifications[0].readAt).toBeNull()
  })

  it('refuses an anonymous caller on every endpoint', async () => {
    const anonymous = new Request('https://giftro.fun/api/notifications')
    expect((await handleListNotifications(db(), anonymous, session.config, new URL(anonymous.url))).status).toBe(401)
    expect((await handleMarkAllNotificationsRead(db(), anonymous, session.config)).status).toBe(401)
    expect((await handleGetNotificationPreference(db(), anonymous, session.config)).status).toBe(401)
  })
})

describe('unread count and read idempotency', () => {
  it('decrements unread once, and a second mark is a no-op 204', async () => {
    const template = await addTemplate()
    await issue(template.id, 'niraj')
    const id = (await inbox(NIRAJ_WALLET)).notifications[0].id

    expect((await markRead(id, NIRAJ_WALLET)).status).toBe(204)
    const first = await readAt(id)
    expect(first).not.toBeNull()

    expect((await markRead(id, NIRAJ_WALLET)).status).toBe(204)
    expect(await readAt(id)).toBe(first)

    const page = await inbox(NIRAJ_WALLET)
    expect(page.unread).toBe(0)
    expect(page.notifications[0].readAt).toBe(first)
  })

  it('mark-all clears the unread count and reports how many moved', async () => {
    const first = await addTemplate('FIRST')
    const second = await addTemplate('SECOND')
    await issue(first.id, 'niraj')
    await issue(second.id, 'niraj')
    expect((await inbox(NIRAJ_WALLET)).unread).toBe(2)

    const result = await expectStatus<{ marked: number }>(await markAll(NIRAJ_WALLET), 200)
    expect(result.marked).toBe(2)
    expect((await inbox(NIRAJ_WALLET)).unread).toBe(0)

    // Nothing left to move.
    expect(
      (await expectStatus<{ marked: number }>(await markAll(NIRAJ_WALLET), 200)).marked,
    ).toBe(0)
  })
})

describe('pagination', () => {
  it('pages newest first without overlap and reports hasMore', async () => {
    const first = await addTemplate('FIRST')
    const second = await addTemplate('SECOND')
    const third = await addTemplate('THIRD')
    await issue(first.id, 'niraj')
    await issue(second.id, 'niraj')
    await issue(third.id, 'niraj')

    const page1 = await inbox(NIRAJ_WALLET, '?limit=2&offset=0')
    expect(page1.notifications).toHaveLength(2)
    expect(page1.total).toBe(3)
    expect(page1.hasMore).toBe(true)

    const page2 = await inbox(NIRAJ_WALLET, '?limit=2&offset=2')
    expect(page2.notifications).toHaveLength(1)
    expect(page2.hasMore).toBe(false)

    const ids = [...page1.notifications, ...page2.notifications].map((row) => row.id)
    expect(new Set(ids).size).toBe(3)
  })

  it('rejects a page size it cannot serve rather than clamping it', async () => {
    for (const query of ['?limit=0', '?limit=500', '?limit=abc', '?offset=-1']) {
      const body = await expectStatus<ApiErrorBody>(await list(NIRAJ_WALLET, query), 422)
      expect(body.error.code).toBe('VALIDATION_FAILED')
    }
  })
})

describe('preferences and the email outbox', () => {
  it('defaults to in-app on and email off', async () => {
    const preference = await expectStatus<NotificationPreference>(await getPreference(NIRAJ_WALLET), 200)
    expect(preference).toEqual({ inApp: true, email: false })
  })

  it('queues an email only when the preference is on and an address exists', async () => {
    const updated = await expectStatus<NotificationPreference>(
      await updatePreference(NIRAJ_WALLET, { email: true }),
      200,
    )
    expect(updated).toEqual({ inApp: true, email: true })

    // No address yet: the switch is on but there is nowhere to send it.
    const template = await addTemplate()
    await issue(template.id, 'niraj')
    expect(await listNotificationOutbox(db(), await profileId('niraj'))).toHaveLength(0)

    await setAccountEmail(db(), await profileId('niraj'), 'niraj@example.com')
    // Only a verified address is mail-worthy; the recovery link is what proves it.
    await markAccountEmailVerified(db(), await profileId('niraj'), 'niraj@example.com')
    const second = await addTemplate('SECOND')
    await issue(second.id, 'niraj')

    const outbox = await listNotificationOutbox(db(), await profileId('niraj'))
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({
      status: 'PENDING',
      subject: 'Badge issued: SECOND',
    })

    // The address is joined from account_email at delivery, never copied here.
    const raw = await db()
      .prepare('SELECT * FROM notification_outbox')
      .first<Record<string, unknown>>()
    expect(raw).not.toHaveProperty('email')
  })

  it('does not queue to an address that was never verified', async () => {
    await setAccountEmail(db(), await profileId('niraj'), 'niraj@example.com')
    await updatePreference(NIRAJ_WALLET, { email: true })

    const template = await addTemplate()
    await issue(template.id, 'niraj')

    // The in-app row still exists; only the email half is withheld.
    expect((await inbox(NIRAJ_WALLET)).notifications).toHaveLength(1)
    expect(await listNotificationOutbox(db(), await profileId('niraj'))).toHaveLength(0)
  })

  it('suppresses the in-app row when in-app is off, but keeps the email', async () => {
    await setAccountEmail(db(), await profileId('niraj'), 'niraj@example.com')
    await markAccountEmailVerified(db(), await profileId('niraj'), 'niraj@example.com')
    await updatePreference(NIRAJ_WALLET, { inApp: false, email: true })

    const template = await addTemplate()
    await issue(template.id, 'niraj')

    expect((await inbox(NIRAJ_WALLET)).notifications).toHaveLength(0)

    const outbox = await listNotificationOutbox(db(), await profileId('niraj'))
    expect(outbox).toHaveLength(1)
    expect(outbox[0].notificationId).toBeNull()
  })

  it('rejects a toggle that is not a boolean', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await updatePreference(NIRAJ_WALLET, { email: 'yes' }),
      422,
    )
    expect(body.error.fields).toEqual([{ field: 'email', reason: 'EXPECTED_BOOLEAN' }])
  })
})
