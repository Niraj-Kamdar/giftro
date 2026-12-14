// F-146: the drain end to end against real D1.
//
// The sender is a fake here on purpose -- what is under test is the contract
// around it: no sender means no send, the address is joined at delivery time,
// unproven addresses are refused, and a failure is retried with backoff before
// it is ever marked FAILED.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile } from '../../src/lib/api/profile'
import {
  markAccountEmailVerified,
  setAccountEmail,
} from '../../src/lib/onboarding/account'
import type { Profile } from '../../src/lib/db/profile'
import {
  drainEmailOutbox,
  MAX_DELIVERY_ATTEMPTS,
  retryDelayMs,
} from '../../src/lib/notification/drain'
import type { EmailMessage, EmailSender } from '../../src/lib/notification/sender'
import { enqueueNotificationEmail } from '../../src/lib/notification/store'
import { expectStatus, post, truncate } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

beforeEach(async () => {
  await db().batch([
    db().prepare('DELETE FROM newsletter_outbox'),
    db().prepare('DELETE FROM newsletter_issue'),
    db().prepare('DELETE FROM newsletter_subscriber'),
    db().prepare('DELETE FROM notification_outbox'),
    db().prepare('DELETE FROM account_email'),
  ])
  await truncate(db())
})

const createProfile = async (handle = 'niraj'): Promise<Profile> =>
  expectStatus<Profile>(
    await handleCreateProfile(
      db(),
      post(
        { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
        authHeaders(await session.walletToken(WALLET)),
      ),
      session.config,
    ),
    201,
  )

type Sent = { messages: EmailMessage[]; sender: EmailSender }

function recordingSender(failures = 0): Sent {
  const messages: EmailMessage[] = []
  let remaining = failures
  return {
    messages,
    sender: {
      name: 'recording',
      async send(message) {
        if (remaining > 0) {
          remaining -= 1
          throw new Error('provider down')
        }
        messages.push(message)
      },
    },
  }
}

type NotificationRow = {
  status: string
  attempts: number
  last_error: string | null
  next_attempt_at: string | null
  sent_at: string | null
}

const notificationRow = (id?: string): Promise<NotificationRow | null> =>
  (id
    ? db().prepare('SELECT * FROM notification_outbox WHERE id = ?').bind(id)
    : db().prepare('SELECT * FROM notification_outbox ORDER BY created_at, id LIMIT 1')
  ).first<NotificationRow>()

async function queue(id: string, profileId: string, purpose: 'NOTIFICATION' | 'RECOVERY') {
  await enqueueNotificationEmail(
    db(),
    { profileId, notificationId: null, subject: `subject ${id}`, body: `body ${id}`, purpose },
    '2026-12-14T12:00:00.000Z',
  )
  // enqueue generates its own id; name the row by subject instead.
  await db()
    .prepare('UPDATE notification_outbox SET id = ? WHERE subject = ?')
    .bind(id, `subject ${id}`)
    .run()
}

async function addSubscriber(id: string, status: 'PENDING' | 'CONFIRMED' | 'UNSUBSCRIBED') {
  await db()
    .prepare(
      `INSERT INTO newsletter_subscriber
         (id, email, status, confirm_token_hash, confirm_expires_at,
          unsubscribe_token, created_at, confirmed_at, unsubscribed_at)
       VALUES (?, ?, ?, NULL, NULL, ?, '2026-01-01T00:00:00.000Z', NULL, NULL)`,
    )
    .bind(id, `${id}@example.dev`, status, `unsub-${id}`)
    .run()
}

async function queueNewsletter(
  id: string,
  subscriberId: string,
  purpose: 'CONFIRMATION' | 'ISSUE',
  createdAt = '2026-01-01T00:00:00.000Z',
) {
  await db()
    .prepare(
      `INSERT INTO newsletter_outbox
         (id, subscriber_id, issue_id, purpose, subject, body, status, attempts, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, 'PENDING', 0, ?)`,
    )
    .bind(id, subscriberId, purpose, `subject ${id}`, `body ${id}`, createdAt)
    .run()
}

describe('no sender configured', () => {
  it('sends nothing and leaves every row PENDING', async () => {
    const profile = await createProfile()
    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    await markAccountEmailVerified(db(), profile.id, 'gm@you.dev')
    await queue('n1', profile.id, 'NOTIFICATION')

    const result = await drainEmailOutbox(db(), null)

    expect(result).toEqual({ sender: null, sent: 0, failed: 0, retried: 0 })
    expect((await notificationRow())?.status).toBe('PENDING')
  })
})

describe('notification outbox', () => {
  it('sends to the verified address joined at delivery and marks the row SENT', async () => {
    const profile = await createProfile()
    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    await markAccountEmailVerified(db(), profile.id, 'gm@you.dev')
    await queue('n1', profile.id, 'NOTIFICATION')

    const { sender, messages } = recordingSender()
    const result = await drainEmailOutbox(db(), sender, {
      now: Date.parse('2026-12-14T12:00:00.000Z'),
    })

    expect(result).toMatchObject({ sender: 'recording', sent: 1, failed: 0, retried: 0 })
    expect(messages).toEqual([{ to: 'gm@you.dev', subject: 'subject n1', text: 'body n1' }])

    const row = await notificationRow()
    expect(row).toMatchObject({ status: 'SENT', attempts: 1, last_error: null })
    expect(row?.sent_at).not.toBeNull()

    // The address lives in account_email only; the queue never copied it.
    const raw = await db()
      .prepare('SELECT * FROM notification_outbox')
      .first<Record<string, unknown>>()
    expect(raw).not.toHaveProperty('email')
  })

  it('refuses an address nobody proved, terminally', async () => {
    const profile = await createProfile()
    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    await queue('n1', profile.id, 'NOTIFICATION')

    const { sender, messages } = recordingSender()
    const result = await drainEmailOutbox(db(), sender)

    expect(messages).toHaveLength(0)
    expect(result.failed).toBe(1)
    expect(await notificationRow()).toMatchObject({
      status: 'FAILED',
      last_error: 'UNVERIFIED_ADDRESS',
      attempts: 0,
    })
  })

  it('lets the recovery link itself reach an unverified address', async () => {
    const profile = await createProfile()
    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    await queue('n1', profile.id, 'RECOVERY')

    const { sender, messages } = recordingSender()
    await drainEmailOutbox(db(), sender)

    expect(messages).toHaveLength(1)
    expect((await notificationRow())?.status).toBe('SENT')
  })

  it('fails a row whose address was cleared instead of retrying forever', async () => {
    const profile = await createProfile()
    await queue('n1', profile.id, 'NOTIFICATION')

    await drainEmailOutbox(db(), recordingSender().sender)

    expect(await notificationRow()).toMatchObject({
      status: 'FAILED',
      last_error: 'NO_ADDRESS',
    })
  })

  it('backs off on a provider failure and succeeds when the row is due again', async () => {
    const profile = await createProfile()
    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    await markAccountEmailVerified(db(), profile.id, 'gm@you.dev')
    await queue('n1', profile.id, 'NOTIFICATION')

    const now = Date.parse('2026-12-14T12:00:00.000Z')
    const first = await drainEmailOutbox(db(), recordingSender(1).sender, { now })
    expect(first).toMatchObject({ sent: 0, failed: 0, retried: 1 })

    const retried = await notificationRow()
    expect(retried).toMatchObject({ status: 'PENDING', attempts: 1, last_error: 'SEND_FAILED' })
    expect(retried?.next_attempt_at).toBe(new Date(now + retryDelayMs(1)).toISOString())

    // Not due yet: the row is not even selected.
    const early = await drainEmailOutbox(db(), recordingSender().sender, {
      now: now + retryDelayMs(1) - 1,
    })
    expect(early.sent).toBe(0)

    // Due: a fresh sender delivers it.
    const { sender, messages } = recordingSender()
    const late = await drainEmailOutbox(db(), sender, { now: now + retryDelayMs(1) })
    expect(late.sent).toBe(1)
    expect(messages).toHaveLength(1)
    expect((await notificationRow())?.status).toBe('SENT')
  })

  it('stops retrying once the attempts are exhausted', async () => {
    const profile = await createProfile()
    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    await markAccountEmailVerified(db(), profile.id, 'gm@you.dev')
    await queue('n1', profile.id, 'NOTIFICATION')

    let now = Date.parse('2026-12-14T12:00:00.000Z')
    for (let attempt = 0; attempt < MAX_DELIVERY_ATTEMPTS; attempt += 1) {
      await drainEmailOutbox(db(), recordingSender(1).sender, { now })
      now += 24 * 60 * 60 * 1000
    }

    expect(await notificationRow()).toMatchObject({
      status: 'FAILED',
      attempts: MAX_DELIVERY_ATTEMPTS,
      last_error: 'SEND_FAILED',
    })
  })
})

describe('newsletter outbox', () => {
  it('sends a confirmation to a pending subscriber and an issue only to a confirmed one', async () => {
    await addSubscriber('pending', 'PENDING')
    await addSubscriber('confirmed', 'CONFIRMED')
    await addSubscriber('gone', 'UNSUBSCRIBED')

    await queueNewsletter('c1', 'pending', 'CONFIRMATION', '2026-01-01T00:00:00.000Z')
    await queueNewsletter('i1', 'confirmed', 'ISSUE', '2026-01-01T00:00:01.000Z')
    await queueNewsletter('i2', 'pending', 'ISSUE', '2026-01-01T00:00:02.000Z')
    await queueNewsletter('i3', 'gone', 'ISSUE', '2026-01-01T00:00:03.000Z')

    const { sender, messages } = recordingSender()
    const result = await drainEmailOutbox(db(), sender)

    expect(result).toMatchObject({ sent: 2, failed: 2 })
    expect(messages.map((message) => message.to).sort()).toEqual([
      'confirmed@example.dev',
      'pending@example.dev',
    ])

    const statuses = await db()
      .prepare('SELECT id, status, last_error FROM newsletter_outbox ORDER BY id')
      .all<{ id: string; status: string; last_error: string | null }>()
    expect(statuses.results).toEqual([
      { id: 'c1', status: 'SENT', last_error: null },
      { id: 'i1', status: 'SENT', last_error: null },
      { id: 'i2', status: 'FAILED', last_error: 'NOT_CONFIRMED' },
      { id: 'i3', status: 'FAILED', last_error: 'UNSUBSCRIBED' },
    ])
  })

  it('drops a queued issue when the subscriber leaves before it is sent', async () => {
    await addSubscriber('confirmed', 'CONFIRMED')
    await queueNewsletter('i1', 'confirmed', 'ISSUE')

    await db()
      .prepare(
        `UPDATE newsletter_subscriber
            SET status = 'UNSUBSCRIBED', unsubscribed_at = '2026-01-02T00:00:00.000Z'
          WHERE id = 'confirmed'`,
      )
      .run()

    const { sender, messages } = recordingSender()
    await drainEmailOutbox(db(), sender)

    expect(messages).toHaveLength(0)
    const row = await db()
      .prepare('SELECT status, last_error FROM newsletter_outbox WHERE id = ?')
      .bind('i1')
      .first<{ status: string; last_error: string }>()
    expect(row).toEqual({ status: 'FAILED', last_error: 'UNSUBSCRIBED' })
  })

  it('marks a confirmation for an already-confirmed subscriber without sending it', async () => {
    await addSubscriber('confirmed', 'CONFIRMED')
    await queueNewsletter('c1', 'confirmed', 'CONFIRMATION')

    const { sender, messages } = recordingSender()
    await drainEmailOutbox(db(), sender)

    expect(messages).toHaveLength(0)
    const row = await db()
      .prepare('SELECT status, last_error FROM newsletter_outbox WHERE id = ?')
      .bind('c1')
      .first<{ status: string; last_error: string }>()
    expect(row).toEqual({ status: 'FAILED', last_error: 'ALREADY_CONFIRMED' })
  })
})
