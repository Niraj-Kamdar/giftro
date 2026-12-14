// API keys end to end against real D1: minting, the once-only secret, listing
// and revocation, and the /api/v1 gate it opens (401/403/429 in the right
// order). Handlers are called directly, like every other API suite.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleCreateApiKey,
  handleListApiKeys,
  handleRevokeApiKey,
} from '../../src/lib/api/apiKey'
import {
  handleV1GetBadge,
  handleV1GetOrg,
  handleV1GetProfile,
  handleV1ListOrgs,
  handleV1ListProfiles,
  handleV1ProfileBadges,
  handleV1Search,
} from '../../src/lib/api/apiKeyV1'
import { handleCreateProfile } from '../../src/lib/api/profile'
import {
  handleCreateBadgeTemplate,
  handleIssueBadge,
  handleV1IssueBadge,
} from '../../src/lib/api/badge'
import { insertOrgMember } from '../../src/lib/db/badge'
import { createWebhook, listWebhookDeliveries } from '../../src/lib/webhook/store'
import {
  API_RATE_LIMITS,
  apiRateLimitKey,
  type ApiKeyView,
} from '../../src/lib/auth/apiKey'
import type { Badge, BadgeTemplate } from '../../src/lib/db/badge'
import type { Profile } from '../../src/lib/db/profile'
import { expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'
import { memoryKv } from '../helpers/kv'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const USER_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const STRANGER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const createProfile = async (handle: string, kind: 'USER' | 'ORG', wallet: string) =>
  expectStatus<Profile>(
    await handleCreateProfile(
      db(),
      post({ handle, kind, displayName: handle.toUpperCase(), joinedOn: '2026-01-01' }, await headersFor(wallet)),
      session.config,
    ),
    201,
  )

type CreatedKey = { key: string; apiKey: ApiKeyView }

const createKey = async (
  body: unknown = { name: 'test' },
  wallet = USER_WALLET,
): Promise<CreatedKey> =>
  expectStatus<CreatedKey>(
    await handleCreateApiKey(db(), post(body, await headersFor(wallet)), session.config),
    201,
  )

const v1Request = (path: string, key?: string, headers: HeadersInit = {}): Request =>
  new Request(`https://giftro.fun${path}`, {
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
  })

beforeEach(async () => {
  await truncate(db())
  await createProfile('niraj', 'USER', USER_WALLET)
  await createProfile('superteam-th', 'ORG', ORG_WALLET)
})

describe('key lifecycle', () => {
  it('returns the key once and never lists it again', async () => {
    const created = await createKey()
    expect(created.key).toMatch(/^gft_[0-9a-f]{12}_[0-9a-f]{64}$/)
    expect(created.apiKey.prefix).toBe(created.key.split('_')[1])
    expect(created.apiKey).not.toHaveProperty('secretHash')

    const list = await expectStatus<{ keys: ApiKeyView[] }>(
      await handleListApiKeys(db(), new Request('https://giftro.fun/api/v1/api-keys', {
        headers: await headersFor(USER_WALLET),
      }), session.config),
      200,
    )
    expect(list.keys).toHaveLength(1)
    expect(JSON.stringify(list)).not.toContain(created.key)
    expect(JSON.stringify(list)).not.toContain('secretHash')

    const row = await db()
      .prepare('SELECT prefix, secret_hash FROM api_key WHERE id = ?')
      .bind(created.apiKey.id)
      .first<{ prefix: string; secret_hash: string }>()
    expect(row!.prefix).toBe(created.apiKey.prefix)
    expect(row!.secret_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row!.secret_hash).not.toContain(created.key)
  })

  it('revokes one key without touching the other, and a revoked key is 401', async () => {
    const first = await createKey({ name: 'first' })
    const second = await createKey({ name: 'second' })

    await expectStatus(
      await handleRevokeApiKey(db(), first.apiKey.id, new Request('https://giftro.fun', {
        method: 'DELETE',
        headers: await headersFor(USER_WALLET),
      }), session.config),
      204,
    )

    const revoked = await handleV1GetProfile(db(), 'niraj', v1Request('/api/v1/profiles/niraj', first.key))
    const body = await expectStatus<ApiErrorBody>(revoked, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')

    await expectStatus(
      await handleV1GetProfile(db(), 'niraj', v1Request('/api/v1/profiles/niraj', second.key)),
      200,
    )
  })

  it('rejects a duplicate active name, and frees the name once revoked', async () => {
    const first = await createKey({ name: 'ci' })

    const duplicate = await handleCreateApiKey(
      db(),
      post({ name: 'ci' }, await headersFor(USER_WALLET)),
      session.config,
    )
    await expectStatus<ApiErrorBody>(duplicate, 409)

    await handleRevokeApiKey(
      db(),
      first.apiKey.id,
      new Request('https://giftro.fun', { method: 'DELETE', headers: await headersFor(USER_WALLET) }),
      session.config,
    )

    const second = await createKey({ name: 'ci' })
    expect(second.apiKey.id).not.toBe(first.apiKey.id)
  })

  it('refuses to revoke another profile\'s key', async () => {    const key = await createKey()
    const response = await handleRevokeApiKey(
      db(),
      key.apiKey.id,
      new Request('https://giftro.fun', { method: 'DELETE', headers: await headersFor(ORG_WALLET) }),
      session.config,
    )
    expect(response.status).toBe(403)
  })

  it('requires a session to manage keys at all', async () => {
    const response = await handleListApiKeys(db(), new Request('https://giftro.fun/api/v1/api-keys'), session.config)
    expect(response.status).toBe(401)
  })
})

describe('the v1 gate', () => {
  it('is 401 without a key, for a malformed key and for an unknown key -- same body', async () => {
    const bodies: string[] = []
    for (const header of [undefined, 'Bearer nope', 'Bearer gft_0123456789ab_' + '0'.repeat(64)]) {
      const response = await handleV1GetProfile(
        db(),
        'niraj',
        v1Request('/api/v1/profiles/niraj', undefined, header ? { authorization: header } : {}),
      )
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toContain('Bearer')
      bodies.push(await response.text())
    }
    expect(new Set(bodies).size).toBe(1)
    expect(bodies[0]).not.toContain('gft_')
  })

  it('is 403 for a valid key without the scope, 200 with it', async () => {
    const key = await createKey({ name: 'narrow', scopes: ['profiles:read'] })

    const search = await handleV1Search(db(), v1Request('/api/v1/search?q=nir', key.key))
    const body = await expectStatus<ApiErrorBody>(search, 403)
    expect(body.error.code).toBe('FORBIDDEN')

    await expectStatus(await handleV1GetProfile(db(), 'niraj', v1Request('/api/v1/profiles/niraj', key.key)), 200)
  })

  it('is 429 when the per-key window is full, with retry hints', async () => {
    const key = await createKey()
    const kv = memoryKv()
    const now = 1_700_000_000_000

    await kv.put(
      apiRateLimitKey('STANDARD', key.apiKey.id, now),
      String(API_RATE_LIMITS.STANDARD.limit),
    )

    const response = await handleV1GetProfile(
      db(),
      'niraj',
      v1Request('/api/v1/profiles/niraj', key.key),
      { kv, now },
    )
    const body = await expectStatus<ApiErrorBody>(response, 429)
    expect(body.error.code).toBe('RATE_LIMITED')
    expect(response.headers.get('retry-after')).toBeTruthy()
    expect(response.headers.get('x-ratelimit-remaining')).toBe('0')
  })

  it('gives an org key the partner tier and a user key the standard one', async () => {
    const user = await createKey({ name: 'user-key' })
    const org = await createKey({ name: 'org-key' }, ORG_WALLET)

    const userResponse = await handleV1GetProfile(db(), 'niraj', v1Request('/api/v1/profiles/niraj', user.key), {
      kv: memoryKv(),
    })
    expect(userResponse.headers.get('x-ratelimit-limit')).toBe(String(API_RATE_LIMITS.STANDARD.limit))

    const orgResponse = await handleV1ListOrgs(db(), v1Request('/api/v1/orgs', org.key), {
      kv: memoryKv(),
    })
    expect(orgResponse.headers.get('x-ratelimit-limit')).toBe(String(API_RATE_LIMITS.PARTNER.limit))
  })

  it('records last_used_at on a successful read', async () => {
    const key = await createKey()
    const now = Date.parse('2026-12-13T12:00:00.000Z')

    expect(key.apiKey.lastUsedAt).toBeNull()
    await handleV1GetProfile(db(), 'niraj', v1Request('/api/v1/profiles/niraj', key.key), { now })

    const row = await db()
      .prepare('SELECT last_used_at FROM api_key WHERE id = ?')
      .bind(key.apiKey.id)
      .first<{ last_used_at: string | null }>()
    expect(row!.last_used_at).toBe('2026-12-13T12:00:00.000Z')
  })
})

describe('v1 reads', () => {
  let key: CreatedKey

  beforeEach(async () => {
    key = await createKey({ name: 'all' })
  })

  it('lists and reads profiles', async () => {
    const list = await expectStatus<{ profiles: Profile[]; total: number }>(
      await handleV1ListProfiles(db(), v1Request('/api/v1/profiles?pageSize=50', key.key)),
      200,
    )
    expect(list.total).toBe(2)

    const profile = await expectStatus<Profile>(
      await handleV1GetProfile(db(), 'NIRAJ', v1Request('/api/v1/profiles/NIRAJ', key.key)),
      200,
    )
    expect(profile.handle).toBe('niraj')

    expect((await handleV1GetProfile(db(), 'ghost', v1Request('/api/v1/profiles/ghost', key.key))).status).toBe(404)
  })

  it('lists only orgs, and a detail that is only an org', async () => {
    const orgs = await expectStatus<{ profiles: Profile[]; total: number }>(
      await handleV1ListOrgs(db(), v1Request('/api/v1/orgs', key.key)),
      200,
    )
    expect(orgs.total).toBe(1)
    expect(orgs.profiles[0].handle).toBe('superteam-th')

    const detail = await expectStatus<{ profile: Profile; verified: boolean; badges: unknown[] }>(
      await handleV1GetOrg(db(), 'superteam-th', v1Request('/api/v1/orgs/superteam-th', key.key)),
      200,
    )
    expect(detail.profile.kind).toBe('ORG')
    expect(detail.verified).toBe(false)

    // A USER handle is not an org, however it is asked for.
    expect((await handleV1GetOrg(db(), 'niraj', v1Request('/api/v1/orgs/niraj', key.key))).status).toBe(404)
  })

  it('searches with the existing ranking and envelope', async () => {
    const response = await handleV1Search(db(), v1Request('/api/v1/search?q=nir', key.key))
    const body = await expectStatus<{ results: { handle: string }[]; page: number; pageCount: number }>(response, 200)
    expect(body.results.map((hit) => hit.handle)).toContain('niraj')
    expect(body.page).toBe(1)
  })

  it('reads badges without ever leaking a claim code', async () => {
    const template = await expectStatus<BadgeTemplate>(
      await handleCreateBadgeTemplate(
        db(),
        'superteam-th',
        post({ kind: 'MEMBERSHIP', name: 'CORE' }, await headersFor(ORG_WALLET)),
        session.config,
      ),
      201,
    )
    // A wallet with no profile yet: the badge is PENDING and gets a claim code.
    const badge = await expectStatus<Badge>(
      await handleIssueBadge(
        db(),
        'superteam-th',
        post({ templateId: template.id, recipient: STRANGER_WALLET }, await headersFor(ORG_WALLET)),
        session.config,
      ),
      201,
    )
    expect(badge.claimCode).toBeTruthy()

    const wall = await expectStatus<{ badges: { id: string }[] }>(
      await handleV1ProfileBadges(db(), 'niraj', v1Request('/api/v1/profiles/niraj/badges', key.key)),
      200,
    )
    expect(wall.badges).toEqual([])

    const detail = await handleV1GetBadge(db(), badge.id, v1Request(`/api/v1/badges/${badge.id}`, key.key))
    const body = await expectStatus<Record<string, unknown>>(detail, 200)
    expect(JSON.stringify(body)).not.toContain(badge.claimCode)
    expect(body).not.toHaveProperty('claimCode')
  })
})

describe('org badge issuance by API key (F-067)', () => {
  const createTemplate = async () =>
    expectStatus<BadgeTemplate>(
      await handleCreateBadgeTemplate(
        db(),
        'superteam-th',
        post({ kind: 'MEMBERSHIP', name: 'CORE' }, await headersFor(ORG_WALLET)),
        session.config,
      ),
      201,
    )

  const issueWithKey = (
    key: string,
    body: unknown,
    handle = 'superteam-th',
  ): Promise<Response> =>
    handleV1IssueBadge(
      db(),
      handle,
      post(body, { authorization: `Bearer ${key}` }),
      {},
      // The outbox drains inline in tests; answer its POST locally rather than
      // letting workerd try the network.
      { fetchImpl: async () => new Response('ok') },
    )

  it('issues to a handle, bumps rev and emits badge.issued without the claim code', async () => {
    const org = await db()
      .prepare("SELECT id FROM profile WHERE handle = 'superteam-th'")
      .first<{ id: string }>()
    const webhook = await createWebhook(db(), {
      profileId: org!.id,
      url: 'https://example.com/hook',
      secret: 'whsec_test',
      events: ['badge.issued'],
    })

    const template = await createTemplate()
    const { key } = await createKey({ name: 'issuer', scopes: ['badges:issue'] }, ORG_WALLET)
    const before = await db()
      .prepare("SELECT rev FROM profile WHERE handle = 'niraj'")
      .first<{ rev: number }>()

    const response = await issueWithKey(key, { templateId: template.id, recipient: 'niraj' })
    const badge = await expectStatus<Badge>(response, 201)
    expect(badge).toMatchObject({ status: 'CLAIMED', recipientWallet: USER_WALLET })
    expect(response.headers.get('x-ratelimit-limit')).toBeTruthy()

    const after = await db()
      .prepare("SELECT rev FROM profile WHERE handle = 'niraj'")
      .first<{ rev: number }>()
    expect(after!.rev).toBe(before!.rev + 1)

    const [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.event).toBe('badge.issued')
    expect(delivery.payload).not.toContain('claimCode')
    expect(delivery.payload).toContain(badge.id)
  })

  it('returns the claim code to the issuer for a pending wallet', async () => {
    const template = await createTemplate()
    const { key } = await createKey({ name: 'issuer', scopes: ['badges:issue'] }, ORG_WALLET)

    const badge = await expectStatus<Badge>(
      await issueWithKey(key, { templateId: template.id, recipient: STRANGER_WALLET }),
      201,
    )
    expect(badge.status).toBe('PENDING')
    expect(badge.claimCode).toBeTruthy()
  })

  it('refuses a key without the issue scope', async () => {
    const template = await createTemplate()
    const { key } = await createKey({ name: 'reader' }, ORG_WALLET)

    const body = await expectStatus<ApiErrorBody>(
      await issueWithKey(key, { templateId: template.id, recipient: 'niraj' }),
      403,
    )
    expect(body.error.message).toContain('badges:issue')
  })

  it('refuses a key that belongs to another profile', async () => {
    const template = await createTemplate()
    const { key } = await createKey({ name: 'mine', scopes: ['badges:issue'] }, USER_WALLET)

    await expectStatus(
      await issueWithKey(key, { templateId: template.id, recipient: 'niraj' }),
      403,
    )
  })

  it('refuses a viewer member, and allows an issuer member', async () => {
    const org = await db()
      .prepare("SELECT id FROM profile WHERE handle = 'superteam-th'")
      .first<{ id: string }>()
    await createProfile('viewer', 'USER', STRANGER_WALLET)
    await insertOrgMember(db(), org!.id, STRANGER_WALLET, 'VIEWER', ORG_WALLET)

    const template = await createTemplate()
    const { key } = await createKey({ name: 'viewer', scopes: ['badges:issue'] }, STRANGER_WALLET)
    await expectStatus(
      await issueWithKey(key, { templateId: template.id, recipient: 'niraj' }),
      403,
    )

    await db()
      .prepare('UPDATE org_member SET role = ? WHERE org_profile_id = ? AND wallet = ?')
      .bind('ISSUER', org!.id, STRANGER_WALLET)
      .run()
    await expectStatus(
      await issueWithKey(key, { templateId: template.id, recipient: 'niraj' }),
      201,
    )
  })

  it('answers 401 without a key, 404 for a non-org and 422 for a bad recipient', async () => {
    const template = await createTemplate()
    const { key } = await createKey({ name: 'issuer', scopes: ['badges:issue'] }, ORG_WALLET)

    await expectStatus(
      await handleV1IssueBadge(
        db(),
        'superteam-th',
        post({ templateId: template.id, recipient: 'niraj' }),
        {},
      ),
      401,
    )
    await expectStatus(
      await issueWithKey(key, { templateId: template.id, recipient: 'niraj' }, 'niraj'),
      404,
    )
    await expectStatus(
      await issueWithKey(key, { templateId: template.id, recipient: '@not a handle' }),
      422,
    )
  })
})
