// Webhooks end to end against real D1: registration and its once-only secret,
// event fan-out, the outbox (delivered, retried, capped, disabled), and the
// signature over the exact bytes a receiver gets.
//
// fetch is injected rather than mocked at the module level, so these assert on
// the real request object the deliverer builds -- headers included -- with no
// network and no interception of anything else.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleCreateProfile, handlePatchProfile } from '../../src/lib/api/profile'
import { handleCreateBadgeTemplate, handleIssueBadge } from '../../src/lib/api/badge'
import {
  handleCreateWebhook,
  handleDeleteWebhook,
  handleListWebhooks,
} from '../../src/lib/webhook/api'
import {
  deliverPendingWebhooks,
  drainWebhookOutbox,
  type FetchLike,
} from '../../src/lib/webhook/deliver'
import {
  enqueueWebhookEvent,
  listWebhookDeliveries,
  WEBHOOK_MAX_ATTEMPTS,
  type WebhookView,
} from '../../src/lib/webhook/store'
import {
  EVENT_HEADER,
  SIGNATURE_HEADER,
  verifyWebhookSignature,
} from '../../src/lib/webhook/sign'
import type { Badge, BadgeTemplate } from '../../src/lib/db/badge'
import type { Profile } from '../../src/lib/db/profile'
import { expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const USER_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const STRANGER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'

const NOW = Date.parse('2026-12-13T12:00:00.000Z')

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

type CreatedWebhook = { webhook: WebhookView; secret: string }

const createWebhook = async (
  body: unknown = { url: 'https://example.com/hook' },
  wallet = ORG_WALLET,
): Promise<CreatedWebhook> =>
  expectStatus<CreatedWebhook>(
    await handleCreateWebhook(db(), post(body, await headersFor(wallet)), session.config),
    201,
  )

/** A scripted fetch: each call shifts one Response (or throws an Error). */
function fakeFetch(script: (Response | Error)[] = []): { fetchImpl: FetchLike; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchImpl: FetchLike = async (input, init = {}) => {
    calls.push({ url: String(input), init })
    const next = script.shift() ?? new Response('ok', { status: 200 })
    if (next instanceof Error) throw next
    return next
  }
  return { fetchImpl, calls }
}

const headerMap = (init: RequestInit): Headers => new Headers(init.headers)

beforeEach(async () => {
  await truncate(db())
  await createProfile('niraj', 'USER', USER_WALLET)
  await createProfile('superteam-th', 'ORG', ORG_WALLET)
})

describe('registration', () => {
  it('returns the signing secret once and never lists it', async () => {
    const { webhook, secret } = await createWebhook()
    expect(secret).toMatch(/^whsec_[0-9a-f]{64}$/)
    expect(webhook).not.toHaveProperty('secret')
    expect(webhook.events).toEqual(['badge.issued', 'profile.updated'])

    const list = await handleListWebhooks(
      db(),
      new Request('https://giftro.fun/api/v1/webhooks', { headers: await headersFor(ORG_WALLET) }),
      session.config,
    )
    const text = await list.text()
    expect(text).not.toContain(secret)
    expect(text).not.toContain('secret')

    // Stored in the clear because signing needs it -- the opposite of a key.
    const row = await db()
      .prepare('SELECT secret FROM webhook WHERE id = ?')
      .bind(webhook.id)
      .first<{ secret: string }>()
    expect(row!.secret).toBe(secret)
  })

  it('validates the URL, the events and a caller-chosen secret', async () => {
    const cases: { body: unknown; field: string }[] = [
      { body: { url: 'http://localhost:8080/hook' }, field: 'url' },
      { body: { url: 'ftp://example.com/hook' }, field: 'url' },
      { body: { url: 'https://example.com/hook', events: ['nope'] }, field: 'events' },
      { body: { url: 'https://example.com/hook', secret: 'short' }, field: 'secret' },
    ]

    for (const { body, field } of cases) {
      const response = await handleCreateWebhook(
        db(),
        post(body, await headersFor(ORG_WALLET)),
        session.config,
      )
      const parsed = await expectStatus<ApiErrorBody>(response, 422)
      expect(parsed.error.fields?.map((entry) => entry.field)).toContain(field)
    }
  })

  it('deletes only its own subscription, and the outbox with it', async () => {
    const { webhook } = await createWebhook()
    await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, { hello: 'world' })
    expect(await listWebhookDeliveries(db(), webhook.id)).toHaveLength(1)

    const strangers = await handleDeleteWebhook(
      db(),
      webhook.id,
      new Request('https://giftro.fun/api/v1/webhooks/x', {
        method: 'DELETE',
        headers: await headersFor(USER_WALLET),
      }),
      session.config,
    )
    expect(strangers.status).toBe(403)

    await expectStatus(
      await handleDeleteWebhook(
        db(),
        webhook.id,
        new Request('https://giftro.fun/api/v1/webhooks/x', {
          method: 'DELETE',
          headers: await headersFor(ORG_WALLET),
        }),
        session.config,
      ),
      204,
    )
    expect(await listWebhookDeliveries(db(), webhook.id)).toHaveLength(0)
  })
})

describe('the outbox', () => {
  it('fans out only to subscriptions that asked for the event', async () => {
    const { webhook } = await createWebhook({ url: 'https://example.com/hook', events: ['profile.updated'] })

    expect(await enqueueWebhookEvent(db(), 'badge.issued', webhook.profileId, {})).toBe(0)
    expect(await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, {})).toBe(1)

    const deliveries = await listWebhookDeliveries(db(), webhook.id)
    expect(deliveries.map((delivery) => delivery.event)).toEqual(['profile.updated'])
  })

  it('delivers the stored bytes with a verifiable signature and marks it delivered', async () => {
    const { webhook, secret } = await createWebhook()
    await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, { hello: 'world' }, new Date(NOW))

    const fake = fakeFetch([new Response('ok', { status: 200 })])
    expect(await deliverPendingWebhooks(db(), { fetchImpl: fake.fetchImpl, now: NOW })).toBe(1)

    expect(fake.calls).toHaveLength(1)
    const [{ url, init }] = fake.calls
    expect(url).toBe('https://example.com/hook')
    expect(init.method).toBe('POST')
    // A redirect would be a second host, unchecked by the registration policy.
    expect(init.redirect).toBe('manual')

    const body = String(init.body)
    const headers = headerMap(init)
    expect(headers.get(EVENT_HEADER)).toBe('profile.updated')
    expect(headers.get('content-type')).toBe('application/json')

    const signature = headers.get(SIGNATURE_HEADER)!
    expect(await verifyWebhookSignature({ secret, payload: body, header: signature, now: NOW })).toBe(true)
    // The secret itself is never transmitted.
    expect(JSON.stringify([...headers.entries()])).not.toContain(secret)
    expect(body).not.toContain(secret)

    const [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.status).toBe('DELIVERED')
    expect(delivery.attempts).toBe(1)
    expect(delivery.deliveredAt).toBeTruthy()
    expect(delivery.lastError).toBeNull()
  })

  it('retries a failed attempt on the next drain and then delivers', async () => {
    const { webhook } = await createWebhook()
    await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, {})

    const fake = fakeFetch([new Response('nope', { status: 500 }), new Response('ok', { status: 200 })])
    expect(await deliverPendingWebhooks(db(), { fetchImpl: fake.fetchImpl, now: NOW })).toBe(0)

    let [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.status).toBe('PENDING')
    expect(delivery.attempts).toBe(1)
    expect(delivery.lastError).toBe('HTTP 500')

    expect(await deliverPendingWebhooks(db(), { fetchImpl: fake.fetchImpl, now: NOW })).toBe(1)
    ;[delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.status).toBe('DELIVERED')
    expect(delivery.attempts).toBe(2)
  })

  it('gives up at the attempt cap and stops calling', async () => {
    const { webhook } = await createWebhook()
    await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, {})

    const fake = fakeFetch(Array.from({ length: 10 }, () => new Response('down', { status: 503 })))
    for (let attempt = 0; attempt < WEBHOOK_MAX_ATTEMPTS; attempt += 1) {
      await deliverPendingWebhooks(db(), { fetchImpl: fake.fetchImpl, now: NOW })
    }

    const [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.status).toBe('FAILED')
    expect(delivery.attempts).toBe(WEBHOOK_MAX_ATTEMPTS)

    // Nothing pending means nothing is fetched, however often it drains.
    await deliverPendingWebhooks(db(), { fetchImpl: fake.fetchImpl, now: NOW })
    expect(fake.calls).toHaveLength(WEBHOOK_MAX_ATTEMPTS)
  })

  it('records a network failure as a constant, never the error text', async () => {
    const { webhook } = await createWebhook()
    await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, {})

    const fake = fakeFetch([new Error('connect ECONNREFUSED https://example.com/hook?token=leak')])
    await deliverPendingWebhooks(db(), { fetchImpl: fake.fetchImpl, now: NOW })

    const [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.lastError).toBe('NETWORK')
    expect(JSON.stringify(delivery)).not.toContain('ECONNREFUSED')
  })

  it('fails a delivery whose subscription was disabled in the meantime', async () => {
    const { webhook } = await createWebhook()
    await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, {})
    await db().prepare('UPDATE webhook SET active = 0 WHERE id = ?').bind(webhook.id).run()

    const fake = fakeFetch()
    await deliverPendingWebhooks(db(), { fetchImpl: fake.fetchImpl, now: NOW })

    const [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.status).toBe('FAILED')
    expect(delivery.lastError).toBe('DISABLED')
    expect(fake.calls).toHaveLength(0)
  })

  it('hands the drain to waitUntil when there is one, and runs it there', async () => {
    const { webhook } = await createWebhook()
    await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, {})

    const fake = fakeFetch([new Response('ok', { status: 200 })])
    const scheduled: Promise<unknown>[] = []
    await drainWebhookOutbox(db(), {
      waitUntil: (promise) => scheduled.push(promise),
      fetchImpl: fake.fetchImpl,
      now: NOW,
    })

    expect(scheduled).toHaveLength(1)
    await Promise.all(scheduled)

    const [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.status).toBe('DELIVERED')
  })
})

describe('events emitted by the existing writes', () => {
  it('emits profile.updated from a real PATCH, and not from an empty one', async () => {
    const { webhook, secret } = await createWebhook()
    const fake = fakeFetch([new Response('ok', { status: 200 }), new Response('ok', { status: 200 })])

    await expectStatus(
      await handlePatchProfile(
        db(),
        'superteam-th',
        patch({ bio: 'hi' }, await headersFor(ORG_WALLET)),
        session.config,
        { fetchImpl: fake.fetchImpl, now: NOW },
      ),
      200,
    )

    const [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.event).toBe('profile.updated')
    expect(delivery.status).toBe('DELIVERED')

    const body = String(fake.calls[0].init.body)
    expect(await verifyWebhookSignature({
      secret,
      payload: body,
      header: headerMap(fake.calls[0].init).get(SIGNATURE_HEADER)!,
      now: NOW,
    })).toBe(true)

    // An empty patch is a no-op: no rev bump, no event.
    await expectStatus(
      await handlePatchProfile(
        db(),
        'superteam-th',
        patch({}, await headersFor(ORG_WALLET)),
        session.config,
        { fetchImpl: fake.fetchImpl, now: NOW },
      ),
      200,
    )
    expect(await listWebhookDeliveries(db(), webhook.id)).toHaveLength(1)
  })

  it('emits badge.issued without the claim code', async () => {
    const { webhook } = await createWebhook()
    const fake = fakeFetch([new Response('ok', { status: 200 })])

    const template = await expectStatus<BadgeTemplate>(
      await handleCreateBadgeTemplate(
        db(),
        'superteam-th',
        post({ kind: 'MEMBERSHIP', name: 'CORE' }, await headersFor(ORG_WALLET)),
        session.config,
      ),
      201,
    )

    // A wallet with no profile: the badge is PENDING, so a claim code exists.
    const badge = await expectStatus<Badge>(
      await handleIssueBadge(
        db(),
        'superteam-th',
        post({ templateId: template.id, recipient: STRANGER_WALLET }, await headersFor(ORG_WALLET)),
        session.config,
        { fetchImpl: fake.fetchImpl, now: NOW },
      ),
      201,
    )
    expect(badge.claimCode).toBeTruthy()

    const [delivery] = await listWebhookDeliveries(db(), webhook.id)
    expect(delivery.event).toBe('badge.issued')

    const body = String(fake.calls[0].init.body)
    expect(body).not.toContain(badge.claimCode!)
    expect(body).not.toContain('claimCode')
    expect(JSON.parse(body)).toMatchObject({
      type: 'badge.issued',
      data: { badge: { id: badge.id }, template: { name: 'CORE' } },
    })
  })

  it('does not log the signing secret when a delivery fails', async () => {
    const { webhook, secret } = await createWebhook()
    await enqueueWebhookEvent(db(), 'profile.updated', webhook.profileId, {})

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await deliverPendingWebhooks(db(), {
        fetchImpl: fakeFetch([new Error(`boom ${secret}`)]).fetchImpl,
        now: NOW,
      })
      const logged = warn.mock.calls.map((args) => args.map(String).join(' ')).join('\n')
      expect(logged).not.toContain(secret)
    } finally {
      warn.mockRestore()
    }
  })
})
