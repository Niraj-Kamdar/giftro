// F-049 / F-110 against real D1: double opt-in, single-use confirmation,
// idempotent unsubscribe, and a fan-out that only ever queues CONFIRMED
// addresses. Handlers are called directly, like the other API suites.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  handleComposeNewsletter,
  handleConfirmNewsletter,
  handleNewsletterSummary,
  handleSubscribeNewsletter,
  handleUnsubscribeNewsletter,
} from '../../src/lib/api/notification'
import { expectStatus, post, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB

beforeEach(async () => {
  await db().batch([
    db().prepare('DELETE FROM newsletter_outbox'),
    db().prepare('DELETE FROM newsletter_issue'),
    db().prepare('DELETE FROM newsletter_subscriber'),
  ])
})

const subscribe = (email: string) => handleSubscribeNewsletter(db(), post({ email }))
const confirm = (token: string) => handleConfirmNewsletter(db(), post({ token }))
const unsubscribe = (token: string) => handleUnsubscribeNewsletter(db(), post({ token }))
const compose = (body: unknown, actor: string | null = 'admin@example.dev') =>
  handleComposeNewsletter(db(), post(body), actor, 'https://giftro.fun')

const CONFIRM = /confirm=([A-Za-z0-9_-]+)/

async function lastConfirmToken(): Promise<string> {
  const row = await db()
    .prepare(
      `SELECT body FROM newsletter_outbox
        WHERE purpose = 'CONFIRMATION'
        ORDER BY created_at DESC, rowid DESC
        LIMIT 1`,
    )
    .first<{ body: string }>()
  return CONFIRM.exec(row!.body)![1]
}

async function subscribeAndConfirm(
  email: string,
): Promise<{ subscriberId: string; unsubscribeToken: string }> {
  await subscribe(email)
  await confirm(await lastConfirmToken())

  const row = await db()
    .prepare('SELECT id, unsubscribe_token FROM newsletter_subscriber WHERE email = ?')
    .bind(email)
    .first<{ id: string; unsubscribe_token: string }>()

  return { subscriberId: row!.id, unsubscribeToken: row!.unsubscribe_token }
}

const statusOf = async (
  email: string,
): Promise<{ status: string; confirm_token_hash: string | null } | null> =>
  db()
    .prepare('SELECT status, confirm_token_hash FROM newsletter_subscriber WHERE email = ?')
    .bind(email)
    .first<{ status: string; confirm_token_hash: string | null }>()

const outboxCount = async (): Promise<number> =>
  (await db().prepare('SELECT COUNT(*) AS n FROM newsletter_outbox').first<{ n: number }>())!.n

describe('subscribe', () => {
  it('creates a PENDING row and queues one confirmation, storing only the hash', async () => {
    const response = await subscribe('GM@You.DEV')
    expect(await expectStatus<{ ok: boolean }>(response, 200)).toEqual({ ok: true })

    expect(await statusOf('gm@you.dev')).toEqual({ status: 'PENDING', confirm_token_hash: expect.any(String) })

    const token = await lastConfirmToken()
    const raw = await db()
      .prepare('SELECT * FROM newsletter_subscriber')
      .first<Record<string, unknown>>()
    expect(JSON.stringify(raw)).not.toContain(token)

    const queued = await db()
      .prepare('SELECT purpose, body FROM newsletter_outbox')
      .first<{ purpose: string; body: string }>()
    expect(queued?.purpose).toBe('CONFIRMATION')
    expect(queued?.body).toContain('https://giftro.fun/digest/newsletter?confirm=')
  })

  it('answers the same for an address already confirmed, and queues nothing new', async () => {
    await subscribeAndConfirm('gm@you.dev')
    const before = await outboxCount()

    const response = await subscribe('gm@you.dev')

    expect(await expectStatus(response, 200)).toEqual({ ok: true })
    expect(await outboxCount()).toBe(before)
    expect((await statusOf('gm@you.dev'))?.status).toBe('CONFIRMED')
  })

  it('rejects a malformed address before writing anything', async () => {
    const body = await expectStatus<ApiErrorBody>(await subscribe('not-an-email'), 422)
    expect(body.error.fields).toEqual([{ field: 'email', reason: 'INVALID' }])
    expect(await outboxCount()).toBe(0)
  })
})

describe('confirm', () => {
  it('confirms exactly once and clears the token', async () => {
    await subscribe('gm@you.dev')
    const token = await lastConfirmToken()

    expect(await expectStatus(await confirm(token), 200)).toEqual({ ok: true, confirmed: true })
    expect(await statusOf('gm@you.dev')).toEqual({ status: 'CONFIRMED', confirm_token_hash: null })

    // Replay: the hash is gone, so the same link matches nothing.
    expect(await expectStatus(await confirm(token), 200)).toEqual({ ok: true, confirmed: false })
  })

  it('refuses a token that was never issued', async () => {
    expect(await expectStatus(await confirm('made-up'), 200)).toEqual({
      ok: true,
      confirmed: false,
    })
  })
})

describe('unsubscribe', () => {
  it('leaves the list and stays left on a replay', async () => {
    const { unsubscribeToken } = await subscribeAndConfirm('gm@you.dev')

    expect(await expectStatus(await unsubscribe(unsubscribeToken), 200)).toEqual({
      ok: true,
      unsubscribed: true,
    })
    expect((await statusOf('gm@you.dev'))?.status).toBe('UNSUBSCRIBED')

    expect(await expectStatus(await unsubscribe(unsubscribeToken), 200)).toEqual({
      ok: true,
      unsubscribed: true,
    })
    expect(await expectStatus(await unsubscribe('not-a-token'), 200)).toEqual({
      ok: true,
      unsubscribed: false,
    })
  })

  it('requires a fresh confirmation to come back', async () => {
    const { unsubscribeToken } = await subscribeAndConfirm('gm@you.dev')
    await unsubscribe(unsubscribeToken)

    await subscribe('gm@you.dev')

    expect((await statusOf('gm@you.dev'))?.status).toBe('PENDING')
  })
})

describe('admin compose', () => {
  it('queues one issue per CONFIRMED subscriber, each with its own unsubscribe link', async () => {
    await subscribeAndConfirm('a@example.dev')
    await subscribeAndConfirm('b@example.dev')
    await subscribe('pending@example.dev')
    const gone = await subscribeAndConfirm('gone@example.dev')
    await unsubscribe(gone.unsubscribeToken)

    const response = await compose({ subject: 'This week', body: 'Hello there.' })
    const text = await response.text()
    const payload = JSON.parse(text) as { queued: number; recipients: number; issueId: string }

    expect(response.status).toBe(201)
    expect(payload).toMatchObject({ queued: 2, recipients: 2 })
    // Counts only: an admin response is not a subscriber list either.
    expect(text).not.toContain('@example.dev')

    const { results } = await db()
      .prepare(
        `SELECT o.body, s.email
           FROM newsletter_outbox o
           JOIN newsletter_subscriber s ON s.id = o.subscriber_id
          WHERE o.purpose = 'ISSUE'
          ORDER BY s.email`,
      )
      .all<{ body: string; email: string }>()

    expect(results.map((row) => row.email)).toEqual(['a@example.dev', 'b@example.dev'])
    for (const row of results) {
      expect(row.body).toContain('Hello there.')
      expect(row.body).toContain('unsubscribe=')
    }
  })

  it('records nothing when nobody has confirmed yet', async () => {
    await subscribe('pending@example.dev')

    const response = await compose({ subject: 'This week', body: 'Hello there.' })

    expect(await expectStatus(response, 201)).toEqual({
      issueId: null,
      queued: 0,
      recipients: 0,
    })
    expect(await outboxCount()).toBe(1) // only the confirmation from subscribe
  })

  it('rejects an empty subject or body with the field named', async () => {
    const emptySubject = await expectStatus<ApiErrorBody>(
      await compose({ subject: '  ', body: 'Hello.' }),
      422,
    )
    expect(emptySubject.error.fields).toEqual([{ field: 'subject', reason: 'REQUIRED' }])

    const emptyBody = await expectStatus<ApiErrorBody>(
      await compose({ subject: 'This week', body: '' }),
      422,
    )
    expect(emptyBody.error.fields).toEqual([{ field: 'body', reason: 'REQUIRED' }])
  })

  it('summarises the audience as counts and never as addresses', async () => {
    await subscribeAndConfirm('a@example.dev')
    await subscribe('pending@example.dev')
    await compose({ subject: 'This week', body: 'Hello there.' })

    const response = await handleNewsletterSummary(db())
    const text = await response.text()
    const payload = JSON.parse(text) as {
      audience: { pending: number; confirmed: number; unsubscribed: number }
      issues: { subject: string; queued: number; createdBy: string | null }[]
    }

    expect(payload.audience).toEqual({ pending: 1, confirmed: 1, unsubscribed: 0 })
    expect(payload.issues[0]).toMatchObject({
      subject: 'This week',
      queued: 1,
      createdBy: 'admin@example.dev',
    })
    // The admin identity is the actor; no SUBSCRIBER address is ever in here.
    expect(text).not.toContain('a@example.dev')
    expect(text).not.toContain('pending@example.dev')
  })
})
